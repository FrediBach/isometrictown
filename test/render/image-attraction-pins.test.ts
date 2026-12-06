import { expect, test } from 'vitest';
import { selectPicture, toImageMode } from '@/app/model';
import { imageScene } from '@/image';
import { centre, inShape, overlapsSite } from '@/image-check';
import { newPin, type AttractionKind, type ImagePin } from '@/image-pins';
import { bestRect } from '@/shape';
import { DEFAULT_SETTINGS } from '@/settings';
import { drawImage, passesWithin } from '../support/draw';
import { PICTURES } from '../support/pictures';

const picture = PICTURES.gradient();
const set = { ...selectPicture(toImageMode(DEFAULT_SETTINGS), picture), imageAmenities: 0 };
const kinds: AttractionKind[] = ['circus', 'windmill', 'ferrisWheel', 'bandstand', 'balloon', 'dinosaur', 'hedgeMaze'];

test('neighbouring attraction pins reserve separate plots and draw their own linework', () => {
  const park = { ...newPin('park', [], 0.3, 0.5), r: 0.26, feather: 0 };
  const pins = [park];
  for (const kind of kinds) pins.push(newPin(kind, pins, park.x, park.y));
  const { scene, cam, tally } = drawImage({ ...set, imagePins: pins }, picture);
  const sites = scene.town.landuse.filter(a => a.sitePin);
  for (const p of pins.slice(1)) {
    expect(scene.pins?.[p.id]).toBe(true);
    const site = sites.find(a => a.sitePin === p.id)!;
    expect(site.cls).toBe(p.kind);
    const rect = bestRect(site.shape[0].pts).rect!;
    expect(Math.abs(rect.ux * cam.cb - rect.uy * cam.sb)).toBeGreaterThan(0.7);
    const [x, y] = centre(site.shape[0].pts);
    const lines = tally.get('ground:attractions/' + p.kind) ?? [];
    expect(lines.some(l => passesWithin(l, cam.sx(x, y), cam.sy(x, y, 0), 7))).toBe(true);
    expect([...scene.town.buildings, ...sites].some(other => other !== site && overlapsSite(other.shape, site.shape[0].pts))).toBe(false);
  }
});

test('attractions surrounded by water report no room and a hidden pin reserves no site', () => {
  const lake = { ...newPin('water', [], 0.5, 0.5), r: 0.3, feather: 0 };
  const pins: ImagePin[] = [lake];
  for (const kind of [...kinds, 'watermill', 'shipwreck'] as const) pins.push(newPin(kind, pins, lake.x, lake.y));
  const hidden = { ...newPin('circus', pins, 0.3, 0.3), off: true };
  const scene = imageScene(picture, { ...set, imagePins: [...pins, hidden] });
  for (const p of pins.slice(1)) expect(scene.pins?.[p.id]).toBe(false);
  expect(scene.pins?.[hidden.id]).toBeUndefined();
  expect(scene.town.landuse.some(a => a.sitePin)).toBe(false);
});

test.each(['watermill', 'shipwreck'] as const)('%s draws on the bank with water on its left', kind => {
  const water = { ...newPin('water', [], 0.3, 0.5), r: 0.17, feather: 0 };
  const pin = newPin(kind, [water], 0.3, 0.32);
  const { scene, tally } = drawImage({ ...set, scale: 750, imagePins: [water, pin] }, picture);
  expect(scene.pins?.[pin.id]).toBe(true);
  const plot = scene.town.landuse.find(a => a.sitePin === pin.id)!.shape[0].pts;
  const [x, y] = centre(plot);
  const length = Math.hypot(plot[2] - plot[0], plot[3] - plot[1]);
  const ux = (plot[2] - plot[0]) / length, uy = (plot[3] - plot[1]) / length;
  const wet = (a: number, b: number) => scene.town.water.some(w => inShape(w, x + a * ux - b * uy, y + a * uy + b * ux));
  if (kind === 'watermill') {
    expect(wet(2, 3.85)).toBe(true);
    for (const a of [-6.2, 6.2]) for (const b of [-5.1, 1.8]) expect(wet(a, b)).toBe(false);
  } else {
    expect(wet(0, 2)).toBe(true);
    expect(wet(0, -2)).toBe(false);
  }
  expect(tally.get('ground:attractions/' + kind)?.length).toBeGreaterThan(0);
});
