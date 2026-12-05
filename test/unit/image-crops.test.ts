/**
 * The town's crops (§9.1 of docs/plans/image-auto-placement.md): each style's share of orchards
 * and vineyards, orchards ringing the villages, crops in runs, and the rows a picture shows.
 */
import { expect, test } from 'vitest';
import { Camera } from '@/camera';
import { cropLook } from '@/image-cues';
import { fitImage, toSheet } from '@/image-fit';
import { FIELDS, patchwork, type Crops } from '@/image-ground';
import { readImage } from '@/image-read';
import { hash } from '@/rng';
import { DEFAULT_SETTINGS, type Settings } from '@/settings';
import type { Shape } from '@/tiles';
import { paint } from '../support/pictures';

/** Farmland 4 km square, cut into parcels with these crops. */
function farm(crops: Crops) {
  const field: Shape = [{ pts: [-2000, -2000, 2000, -2000, 2000, 2000, -2000, 2000], seam: new Uint8Array(4) }];
  return patchwork([field], FIELDS, (x, y, salt) => hash(Math.round(x), Math.round(y), 7, salt), undefined, crops).cover.filter((a) => a.shape.length && ['farmland', 'orchard', 'vineyard'].includes(a.cls));
}
const share = (cover: ReturnType<typeof farm>, cls: string) => cover.filter((a) => a.cls === cls).length / cover.length;

test("each style's crops keep its share of the farmland, and come in runs", () => {
  const cover = farm({ share: [0.15, 0.25] });
  expect(cover.length).toBeGreaterThan(400);
  expect(share(cover, 'orchard')).toBeGreaterThan(0.1);
  expect(share(cover, 'orchard')).toBeLessThan(0.21);
  expect(share(cover, 'vineyard')).toBeGreaterThan(0.18);
  expect(share(cover, 'vineyard')).toBeLessThan(0.32);
  // Parcels along a strip come one after another: a vineyard is more often followed by another than any parcel is a vineyard.
  let after = 0, vines = 0;
  for (let k = 1; k < cover.length; k++) if (cover[k - 1].cls === 'vineyard') {
    vines++;
    if (cover[k].cls === 'vineyard') after++;
  }
  expect(after / vines).toBeGreaterThan(share(cover, 'vineyard') + 0.15);
  // A style whose places have no vineyards gets none.
  expect(share(farm({ share: [0.1, 0] }), 'vineyard')).toBe(0);
});

test('orchards ring the villages', () => {
  const cover = farm({ share: [0.12, 0.05], nearTown: (x) => x < 0 });
  const side = (s: number) => cover.filter((a) => Math.sign(a.shape[0].pts[0] + a.shape[0].pts[2]) === s);
  expect(share(side(-1), 'orchard')).toBeGreaterThan(2 * share(side(1), 'orchard'));
});

test('the picture asks for a vineyard where it shows rows, with them running its way, and an orchard where it is dotted', () => {
  const set: Settings = { ...structuredClone(DEFAULT_SETTINGS), source: 'image', scale: 2500, tilt: 40, sheet: 'a3', power: false };
  const cam = new Camera(set);
  const placed = fitImage(cam.rect, 300, 200, set.imageFit, set.imageFocus);
  const [x, y] = cam.ground(...toSheet(placed, 150, 100));
  const parcel = [x - 120, y - 80, x + 120, y - 80, x + 120, y + 80, x - 120, y + 80];
  // Rows across the picture at a slant, one way on the sheet.
  const rows = readImage(paint('Rows', (u, v) => (Math.sin((u * 300 + v * 200 * 0.6) * Math.PI / 2) > 0 ? [80, 110, 50] : [170, 180, 120])), set, cam.rect);
  const look = cropLook(rows, cam, parcel)!;
  expect(look.rows).toBeGreaterThan(0.4);
  expect(look.rows).toBeGreaterThan(look.dots);
  // The rows run across the stripes' gradient on the sheet.
  const [ux, uy] = look.axis!;
  const sx = cam.sx(x + ux, y + uy) - cam.sx(x, y), sy = cam.sy(x + ux, y + uy, 0) - cam.sy(x, y, 0);
  expect(Math.abs((sx * 1 + sy * 0.4) / Math.hypot(sx, sy) / Math.hypot(1, 0.4))).toBeLessThan(0.2);
  const plain = cropLook(readImage(paint('Plain', () => [125, 145, 80]), set, cam.rect), cam, parcel)!;
  expect(plain.rows).toBeLessThan(0.1);
  expect(plain.dots).toBeLessThan(0.1);
  const dotted = cropLook(readImage(paint('Dots', (u, v) => (hash(Math.floor(u * 150), Math.floor(v * 100), 3, 1) < 0.3 ? [60, 90, 40] : [150, 170, 100])), set, cam.rect), cam, parcel)!;
  expect(dotted.dots).toBeGreaterThan(dotted.rows);
});
