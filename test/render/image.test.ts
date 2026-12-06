/**
 * Whole drawings in image mode, from pictures made in code. Each is checked against its golden
 * (`test/golden/image-<id>.json`, with its likeness) and against the rules every sheet keeps.
 * Image mode fetches nothing, so here any fetch fails the drawing.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { pointInRing, toRing } from '@/geo';
import { imageScene, plausibility } from '@/image';
import { inShape } from '@/image-check';
import { fitImage } from '@/image-fit';
import { sheetOutline } from '@/image-masks';
import { streetRules } from '@/image-streets';
import { predict } from '@/image-tune';
import { labelAt } from '@/image-zones';
import { sheetChecks } from '../support/checks';
import { pinClock } from '../support/clock';
import { drawImage, pretty, summary, type ImageSheet } from '../support/draw';
import { IMAGE_CASES } from '../support/image-cases';
import { PICTURES } from '../support/pictures';
import { zoningMasks } from '../support/zoning-masks';

pinClock();

const OUT = path.resolve(import.meta.dirname, '../out');
mkdirSync(OUT, { recursive: true });

/**
 * Likeness floors (§18.2): each case's score as its golden was accepted at M5, less a little. A
 * change that makes a picture read worse fails here even when its golden is updated.
 */
const FLOOR: Record<string, number> = { gradient: 0.649, disc: 0.42, bands: 0.393, stripes: 0.494, cross: 0.723, landscape: 0.651 };

beforeAll(() => {
  vi.stubGlobal('fetch', (input: unknown) => {
    throw new Error(`Image mode fetched ${String(input)}`);
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const sheets = new Map<string, ImageSheet>();
const r3 = (v: number) => Math.round(v * 1000) / 1000;

describe.each(IMAGE_CASES)('image $id', ({ id, picture, what, set }) => {
  let s: ImageSheet;
  beforeAll(() => {
    s = drawImage(set, PICTURES[picture]());
    sheets.set(id, s);
    writeFileSync(path.join(OUT, `image-${id}.svg`), s.svg);
  });

  test(`matches its golden: ${what}`, async () => {
    const l = s.likeness;
    const golden = { likeness: { score: r3(l.score), dE: l.dE.map(r3), ssim: r3(l.ssim) }, ...summary(s) };
    await expect(`${pretty(golden)}\n`).toMatchFileSnapshot(`../golden/image-${id}.json`);
  });

  test('is a fictional place in the chosen style, with no map credit', () => {
    expect(s.region.country).toBe('Image');
    if (set.style !== 'auto') expect(s.region.style).toBe(set.style);
    expect(s.svg).not.toMatch(/OpenStreetMap/i);
    expect(s.svg).toContain(`<title>${set.imageName}, Isometric Town</title>`);
  });

  test('lays out a plausible town (§11.4)', () => {
    expect(plausibility(s.scene.town)).toEqual([]);
  });

  test('seeded zoning masks change the plan and lay their districts on the ground', () => {
    const pic = PICTURES[picture]();
    const masks = zoningMasks(id, 1, pic.w, pic.h);
    expect(zoningMasks(id, 1, pic.w, pic.h)).toEqual(masks);
    expect(zoningMasks(id, 2, pic.w, pic.h).map(m => m.pts)).not.toEqual(masks.map(m => m.pts));
    const scene = imageScene(pic, { ...set, imageMasks: masks });
    const { cam, town } = scene;
    expect(plausibility(town)).toEqual([]);
    expect(streetRules(scene.streets)).toEqual([]);
    const placed = fitImage(cam.rect, pic.w, pic.h, set.imageFit, set.imageFocus);
    const outlines = masks.map(m => sheetOutline(m, placed, pic.w, pic.h));
    // Stay a ground cell and a mask sample clear of either side of the feather.
    const margins = masks.map(m => m.feather * Math.min(placed.w, placed.h) / 2 + scene.zones.cell * cam.s + 2);
    const core = (i: number, sx: number, sy: number) => pointInRing(sx, sy, outlines[i]) && toRing(sx, sy, outlines[i]) > margins[i]
      && outlines.slice(i + 1).every((p, j) => !pointInRing(sx, sy, p) && toRing(sx, sy, p) > margins[i + j + 1]);
    const buildings = {
      works: ['industrial', 'warehouse'], suburb: ['house'], rows: ['terrace'],
      old: ['terrace', 'apartments'], blocks: ['apartments'], towers: ['apartments'],
    };
    const wanted = buildings[masks[0].zone as keyof typeof buildings];
    expect(town.tagged.some(b => wanted.includes(b.building ?? '') && core(0, cam.sx(b.x, b.y), cam.sy(b.x, b.y, 0))), masks[0].zone).toBe(true);
    const covers = (classes: string[]) => town.cover.filter(a => classes.includes(a.cls)).map(a => a.shape);
    const ground = {
      water: town.water, plaza: town.plazas, sand: covers(['beach']), meadow: covers(['meadow', 'scrub', 'wetland']),
      field: covers(['farmland', 'orchard', 'vineyard']), park: town.green, wood: town.wood, allot: covers(['allotments']),
    };
    const open = ground[masks[1].zone as keyof typeof ground];
    let changed = 0, foundGround = false;
    for (const i of [0, 1]) {
      let cells = 0, matches = 0;
      for (let sy = cam.rect[1] + 2; sy < cam.rect[3]; sy += 4) for (let sx = cam.rect[0] + 2; sx < cam.rect[2]; sx += 4) {
        if (!core(i, sx, sy)) continue;
        const [x, y] = cam.ground(sx, sy);
        cells++;
        if (labelAt(scene.zones, x, y) === masks[i].zone) matches++;
        if (labelAt(s.scene.zones, x, y) !== masks[i].zone) changed++;
        if (i === 1 && !foundGround) foundGround = open.some(p => inShape(p, x, y));
      }
      expect(cells, masks[i].zone).toBeGreaterThan(0);
      expect(matches, masks[i].zone).toBe(cells);
    }
    expect(changed).toBeGreaterThan(0);
    expect(foundGround, masks[1].zone).toBe(true);
  });

  test('scores above its likeness floor', () => {
    expect(s.likeness.score).toBeGreaterThan(FLOOR[id]);
  });

  test('the calibration still predicts the ink each pen lays down (§7.3)', () => {
    // The materials, laid on the town as built, against the strokes drawn, over the image.
    const p = predict(structuredClone(s.scene.blocks), s.scene.zones, s.scene.target, s.scene.cam, s.scene.set, s.scene.box);
    const w = s.scene.target.weight;
    const drawn = s.cov.map((plane) => {
      let [sum, n] = [0, 0];
      for (let i = 0; i < plane.length; i++) if (w[i] > 0) [sum, n] = [sum + plane[i], n + 1];
      return sum / n;
    });
    const total = (v: number[]) => v.reduce((a, x) => a + x, 0);
    // The whole ink closely; each pen loosely, since how much roof against wall shows depends on
    // which way the rows run, which the materials average over.
    const close = (predicted: number, real: number, share: number, least: number) => expect(Math.abs(predicted - real), `predicted ${predicted.toFixed(3)}, drawn ${real.toFixed(3)}`).toBeLessThan(Math.max(least, share * real));
    close(total(p.pens), total(drawn), 0.2, 0.015);
    if (!set.mono) p.pens.forEach((v, k) => close(v, drawn[k], 0.5, 0.02));
  });

  sheetChecks(() => s, set);
});

test('drawing from a picture is repeatable', () => {
  const first = sheets.get('gradient')!;
  // Another copy of the same picture, after other pictures were laid out in between.
  const again = drawImage(first.set, PICTURES.gradient());
  expect(again.svg === first.svg).toBe(true);
});
