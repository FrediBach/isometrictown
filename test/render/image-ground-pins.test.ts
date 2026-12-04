import { expect, test } from 'vitest';
import { selectPicture, toImageMode } from '@/app/model';
import { inShape } from '@/image-check';
import { fitImage, toSheet } from '@/image-fit';
import { FIELDS, patchwork } from '@/image-ground';
import { newPin, placePins, type PlacedPin } from '@/image-pins';
import { DEFAULT_SETTINGS } from '@/settings';
import type { Shape } from '@/tiles';
import { drawImage, passesWithin } from '../support/draw';
import { fixturePicture, PICTURES } from '../support/pictures';

const cam = { sx: (x: number) => x, sy: (_x: number, y: number) => y };
const field: Shape = [{ pts: [0, 0, 60, 0, 60, 25, 0, 25], seam: new Uint8Array(4) },
  { pts: [27, 7, 27, 18, 35, 18, 35, 7], seam: new Uint8Array(4) }];
const vary = (_x: number, _y: number, salt: number) => salt === 14071 ? 0 : 0.6;
const cropPin = (kind: 'orchard' | 'vineyard', x: number, y: number, sr = 1, sf = 0): PlacedPin =>
  ({ kind, id: kind, x, y, sx: x, sy: y, sr, sf });

test('a pin plants a small parcel, keeps its hole and gives the last pin on that parcel the crop', () => {
  const orchard = cropPin('orchard', 10, 10);
  const vines = cropPin('vineyard', 50, 10);
  const plain = patchwork([field], FIELDS, vary);
  const fruit = patchwork([field], FIELDS, vary, { cam, pins: [orchard] });
  const changed = patchwork([field], FIELDS, vary, { cam, pins: [orchard, vines] });
  expect(plain.cover.map(a => a.cls)).toEqual(['meadow']);
  expect(fruit.cover.map(a => a.cls)).toEqual(['orchard']);
  expect(changed.cover.map(a => a.cls)).toEqual(['vineyard']);
  expect(changed.tracks).toEqual(plain.tracks);
  const shape = changed.cover[0].shape;
  expect(shape[0]).toEqual(plain.cover[0].shape[0]);
  expect(shape).toHaveLength(2);
  expect(inShape(shape, 30, 12)).toBe(false);
  expect(patchwork([field], FIELDS, vary, { cam, pins: [cropPin('orchard', 30, 12)] })).toEqual(plain);
});

test('the soft edge can leave a whole neighbouring parcel to its usual crop', () => {
  // The centre of this parcel is ten metres inside the circle and outside the feather's firm core.
  const parcel: Shape = [{ pts: [0, 0, 80, 0, 80, 40, 0, 40], seam: new Uint8Array(4) }];
  const vine = cropPin('vineyard', 100, 20, 70);
  const choose = (salt: number) => (x: number, y: number, k: number) => k === 14775 ? salt : vary(x, y, k);
  const planted = (p: PlacedPin, roll: number) => patchwork([parcel], FIELDS, choose(roll), { cam, pins: [p] }).cover[0].cls;
  expect(planted(vine, 0.99)).toBe('vineyard');
  expect(planted({ ...vine, sf: 60 }, 0.99)).toBe('farmland');
  expect(planted({ ...vine, sf: 60 }, 0.1)).toBe('vineyard');
});

test('a sheet draws each pinned ground cover and reports a crop superseded on its parcel', () => {
  const picture = PICTURES.gradient();
  const pins = [
    { ...newPin('orchard', [], 0.2, 0.3), id: 'a' },
    { ...newPin('vineyard', [], 0.2, 0.3), id: 'b' },
    { ...newPin('orchard', [], 0.72, 0.3), id: 'c' },
    { ...newPin('meadow', [], 0.2, 0.7), id: 'd' },
    { ...newPin('sand', [], 0.72, 0.7), id: 'e' },
  ].map(p => ({ ...p, r: 0.12 }));
  const drawn = drawImage({ ...DEFAULT_SETTINGS, source: 'image', image: picture.id, imagePins: pins,
    sheet: 'a4', scale: 2500, tilt: 40 }, picture);
  expect(drawn.scene.pins).toEqual({ a: false, b: true, c: true, d: true, e: true });
  for (const key of ['ground/vineyards', 'trees/orchard-trees/broadleaf', 'ground/meadows', 'ground/beach-sand']) {
    expect(drawn.tally.has(key), key).toBe(true);
  }
});

test('a pinned orchard too small for tree crowns draws rows of dots at the standard pen width', () => {
  const picture = PICTURES.gradient();
  const orchard = { ...newPin('orchard', [], 0.72, 0.3), r: 0.12 };
  const drawn = drawImage({ ...DEFAULT_SETTINGS, source: 'image', image: picture.id, imagePins: [orchard],
    sheet: 'a4', scale: 8000, tilt: 40 }, picture);
  const { cam, set } = drawn;
  const placed = fitImage(cam.rect, picture.w, picture.h, set.imageFit, set.imageFocus);
  const [x, y] = toSheet(placed, orchard.x * picture.w, orchard.y * picture.h);
  expect(drawn.scene.pins).toEqual({ [orchard.id]: true });
  const dots = drawn.tally.get('ground/orchards') ?? [];
  expect(dots.filter(l => Math.hypot(l[0] - x, l[1] - y) < 5).length).toBeGreaterThan(3);
});

test('long vineyard rows run through the clicked part of a broad parcel at the default zoom', () => {
  const picture = fixturePicture('logo');
  const vine = newPin('vineyard', [], 0.23, 0.26);
  const set = selectPicture(toImageMode(DEFAULT_SETTINGS), picture);
  const { cam, scene, tally } = drawImage({ ...set, imagePins: [vine] }, picture);
  const placed = fitImage(cam.rect, picture.w, picture.h, set.imageFit, set.imageFocus);
  const [p] = placePins([vine], cam, placed, picture.w, picture.h);
  expect(scene.pins?.[p.id]).toBe(true);
  const rows = tally.get('ground/vineyards') ?? [];
  expect(rows.filter(row => passesWithin(row, p.sx, p.sy, p.sr)).length).toBeGreaterThanOrEqual(3);
});

test('marsh, scrub and exposed rock draw where pinned, with the later cover winning the same ground', () => {
  const picture = PICTURES.gradient();
  const base = selectPicture(toImageMode(DEFAULT_SETTINGS), picture);
  const meadow = newPin('meadow', []);
  const marsh = newPin('marsh', [meadow]);
  const scrub = newPin('scrub', [meadow, marsh], 0.23, 0.26);
  const rock = newPin('rock', [meadow, marsh, scrub], 0.73, 0.68);
  const pins = [meadow, marsh, scrub, rock];
  const { scene, cam, tally } = drawImage({ ...base, imagePins: pins }, picture);
  expect(scene.pins).toEqual({ [meadow.id]: false, [marsh.id]: true, [scrub.id]: true, [rock.id]: true });
  const placed = fitImage(cam.rect, picture.w, picture.h, base.imageFit, base.imageFocus);
  for (const [pin, facet] of [[marsh, /^ground\/marsh$/], [scrub, /\/scrub-bushes\//], [rock, /^ground\/rock$/]] as const) {
    const [p] = placePins([pin], cam, placed, picture.w, picture.h);
    const visible = [...tally].some(([name, lines]) => facet.test(name) && lines.some(line => passesWithin(line, p.sx, p.sy, p.sr)));
    expect(visible, pin.kind).toBe(true);
  }
});
