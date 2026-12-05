/**
 * The town's shops beyond its high street, and the roundabouts a junction's place asks for
 * (§7.4 and §7.5 of docs/plans/image-auto-placement.md).
 */
import { expect, test } from 'vitest';
import { Camera } from '@/camera';
import { amenitiesOf } from '@/image-amenities';
import { Footprints, Ground } from '@/image-check';
import { discCue } from '@/image-cues';
import { fitImage, toSheet } from '@/image-fit';
import { controlOf, roundaboutOdds } from '@/image-junctions';
import { readImage } from '@/image-read';
import { homesOf } from '@/image-siting';
import type { Graph } from '@/image-streets';
import { LABELS, type Label } from '@/image-tone';
import type { Zones } from '@/image-zones';
import { DEFAULT_SETTINGS, type Settings } from '@/settings';
import { STYLES } from '@/styles';
import { empty, type Town } from '@/tiles';
import { paint } from '../support/pictures';

/** A square kilometre of one label in cells of 10 m. */
function land(label: Label): Zones {
  const W = 100, n = W * W;
  return { x0: -500, y0: -500, cell: 10, W, H: W, label: new Uint8Array(n).fill(LABELS.indexOf(label)), level: new Float32Array(n).fill(0.5), warmth: new Float32Array(n).fill(1), sp: new Int32Array(n) };
}

/** A crossroads at the middle of two streets of these classes, with terraces fronting each arm. */
function crossroads(across: string, along: string): { town: Town; graph: Graph } {
  const town = empty();
  town.ways.push({ pts: [-300, 0, 300, 0], kind: 'road', cls: across, width: 8 }, { pts: [0, -300, 0, 300], kind: 'road', cls: along, width: 8 });
  for (let d = 12; d <= 290; d += 8)
    for (const s of [-1, 1]) town.tagged.push({ x: s * d, y: 9, building: 'terrace' }, { x: 9, y: s * d, building: 'terrace' });
  const graph: Graph = {
    nodes: [0, 0, -300, 0, 300, 0, 0, -300, 0, 300],
    edges: [1, 2, 3, 4].map((b) => ({ a: 0, b, pts: [0, 0, 0, 0], cls: b < 3 ? across : along, main: false })),
  };
  return { town, graph };
}

/** The shops the town gets, beyond any core, with `vary` choosing. */
function shops(label: Label, across: string, along: string, style: string, vary: (x: number, y: number, salt: number) => number) {
  const { town, graph } = crossroads(across, along);
  const z = land(label);
  amenitiesOf(town, { z, cores: [], set: { likeness: 0.6, scale: 2500 }, ground: new Ground(town), laid: new Footprints(), vary, homes: homesOf(z), graph, style: STYLES[style as keyof typeof STYLES] }, []);
  return town.pois.filter((p) => p.cls === 'shop');
}

test('a local parade of a few shops stands at the junction of a main street beyond the core', () => {
  const parade = shops('suburb', 'tertiary', 'minor', 'central', (_x, _y, salt) => (salt === 14222 ? 0.5 : 0.99));
  expect(parade.length).toBeGreaterThanOrEqual(3);
  expect(parade.length).toBeLessThanOrEqual(8);
  for (const p of parade) expect(Math.hypot(p.x, p.y)).toBeLessThan(70);
  // A junction of quiet streets gets none, and neither does a single terrace elsewhere.
  expect(shops('suburb', 'minor', 'minor', 'central', () => 0.99)).toEqual([]);
});

test('a corner shop stands at a junction among terraces, more often in the styles that have them', () => {
  const corner = shops('rows', 'minor', 'minor', 'british', (_x, _y, salt) => (salt === 14223 ? 0.2 : 0.99));
  expect(corner).toHaveLength(1);
  expect(Math.hypot(corner[0].x, corner[0].y)).toBeLessThan(18);
  // The same roll leaves a Nordic junction without one.
  expect(shops('rows', 'minor', 'minor', 'nordic', (_x, _y, salt) => (salt === 14223 ? 0.2 : 0.99))).toEqual([]);
});

test("a junction's place raises its odds of being a roundabout", () => {
  const arms = ['secondary', 'tertiary', 'minor', 'minor'];
  const count = (odds: number) => [...Array(2000).keys()].filter((k) => controlOf(arms, 'suburb', 'central', (k + 0.5) / 2000, 0, odds) === 'roundabout').length;
  expect(count(1)).toBe([...Array(2000).keys()].filter((k) => controlOf(arms, 'suburb', 'central', (k + 0.5) / 2000) === 'roundabout').length);
  expect(count(roundaboutOdds(arms, true, 0, 0))).toBeGreaterThan(count(1));
  expect(roundaboutOdds(arms, false, 0, 1)).toBe(1);
  expect(roundaboutOdds([...arms, 'minor'], false, 0, 0)).toBeGreaterThan(1);
  expect(roundaboutOdds(arms, false, 0.6, 1)).toBeCloseTo(1 + 9 * 0.6);
});

test('the picture shows a roundabout as a pale disc of its size, not as a pale street', () => {
  const set: Settings = { ...structuredClone(DEFAULT_SETTINGS), source: 'image', scale: 2500, tilt: 40, sheet: 'a3', power: false };
  const cam = new Camera(set);
  const placed = fitImage(cam.rect, 300, 200, set.imageFit, set.imageFocus);
  const [x, y] = cam.ground(...toSheet(placed, 150, 100));
  // A pale disc about 20 m across on the sheet's middle, on grey.
  const r = (20 * cam.s) * placed.ppm;
  const disc = readImage(paint('Disc', (u, v) => (Math.hypot(u * 300 - 150, (v * 200 - 100) / Math.sin((40 * Math.PI) / 180)) < r ? [240, 240, 240] : [110, 110, 110])), set, cam.rect);
  expect(discCue(disc, cam, x, y, 20)).toBeGreaterThan(0.8);
  expect(discCue(disc, cam, x + 150, y, 20)).toBe(0);
  const street = readImage(paint('Street', (u) => (Math.abs(u * 300 - 150) < r / 2 ? [240, 240, 240] : [110, 110, 110])), set, cam.rect);
  expect(discCue(street, cam, x, y, 20)).toBeLessThan(0.3);
});
