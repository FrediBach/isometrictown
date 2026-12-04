import { expect, test } from 'vitest';
import { selectPicture, toImageMode } from '@/app/model';
import { imageScene } from '@/image';
import { centre, inShape, overlapsSite } from '@/image-check';
import { newPin } from '@/image-pins';
import { DEFAULT_SETTINGS } from '@/settings';
import { bestRect } from '@/shape';
import { drawImage, passesWithin } from '../support/draw';
import { fixturePicture, PICTURES } from '../support/pictures';

test('a default park pin fits a full tennis court across its edge when the park itself is too small', () => {
  const pic = PICTURES.gradient(), park = newPin('park', []), court = newPin('tennis', [park]);
  const base = { ...DEFAULT_SETTINGS, source: 'image' as const, image: pic.id, scale: 1000 };
  const plain = imageScene(pic, { ...base, imagePins: [park] });
  const at = plain.cam.ground(plain.cam.cx, plain.cam.cy);
  const host = plain.town.green.find(a => inShape(a, ...at))!;
  expect(bestRect(host[0].pts).rect!.L).toBeLessThan(26);
  const s = imageScene(pic, { ...base, imagePins: [park, court] });
  expect(s.pins).toEqual({ [park.id]: true, [court.id]: true });
  const shape = s.town.landuse.find(a => a.sitePin === court.id)!.shape;
  const site = shape[0].pts;
  expect(inShape(host, ...centre(site))).toBe(true);
  expect(bestRect(site).rect!.L).toBeCloseTo(26);
  expect(bestRect(site).rect!.w).toBeCloseTo(14);
  expect(s.town.buildings.some(b => overlapsSite(b.shape, site))).toBe(false);
  expect([...s.town.water, ...s.town.wood].some(a => overlapsSite(a, site))).toBe(false);
  expect(s.town.pois.some(p => p.sub === 'tennis' && inShape(shape, p.x, p.y))).toBe(true);
  // Removing the court restores the original lots from the cached street layout.
  expect(imageScene(pic, { ...base, imagePins: [park] }).town).toEqual(plain.town);
});

test('a standalone basketball pin reserves a court before ordinary houses take the site', () => {
  const pic = PICTURES.gradient(), court = newPin('basketball', []);
  const base = { ...DEFAULT_SETTINGS, source: 'image' as const, image: pic.id, scale: 2500, tilt: 40 };
  const plain = imageScene(pic, base);
  const s = imageScene(pic, { ...base, imagePins: [court] });
  expect(s.pins).toEqual({ [court.id]: true });
  const site = s.town.landuse.find(a => a.sitePin === court.id)!.shape[0].pts;
  expect(plain.town.buildings.some(b => overlapsSite(b.shape, site))).toBe(true);
  expect(s.town.buildings.some(b => overlapsSite(b.shape, site))).toBe(false);
  expect(s.town.green.some(a => overlapsSite(a, site))).toBe(false);
  expect(s.town.pois.some(p => p.sub === 'basketball')).toBe(true);
});

test('a court pin cannot displace a pond that covers its entire search area', () => {
  const pic = PICTURES.gradient(), pond = { ...newPin('water', []), r: 0.24 }, court = newPin('tennis', [pond]);
  const s = imageScene(pic, { ...DEFAULT_SETTINGS, source: 'image', image: pic.id, scale: 2500, tilt: 40, imagePins: [pond, court] });
  expect(s.pins).toEqual({ [pond.id]: true, [court.id]: false });
  expect(s.town.landuse.some(a => a.sitePin === court.id)).toBe(false);
});

test('a football pitch and a 25 m pool share a park with separate sites and local plotted markings', () => {
  const pic = PICTURES.gradient();
  const base = selectPicture(toImageMode(DEFAULT_SETTINGS), pic);
  const park = newPin('park', []), football = newPin('football', [park]), pool = newPin('pool', [park, football]);
  const { scene, cam, tally } = drawImage({ ...base, imagePins: [park, football, pool] }, pic);
  expect(scene.pins).toEqual({ [park.id]: true, [football.id]: true, [pool.id]: true });
  const pitch = scene.town.landuse.find(a => a.sitePin === football.id)!.shape;
  const water = scene.town.landuse.find(a => a.sitePin === pool.id)!.shape;
  expect(scene.town.pools).toContainEqual(water);
  expect(overlapsSite(water, pitch[0].pts)).toBe(false);
  for (const [shape, length, width, layer] of [
    [pitch, 58, 38, 'ground/pitches/soccer'], [water, 25, 12.5, 'water/pools'],
  ] as const) {
    const r = bestRect(shape[0].pts).rect!;
    expect(r.L).toBeCloseTo(length);
    expect(r.w).toBeCloseTo(width);
    expect(scene.town.buildings.some(b => overlapsSite(b.shape, shape[0].pts))).toBe(false);
    const sx = cam.sx(r.cx, r.cy), sy = cam.sy(r.cx, r.cy, 0);
    expect(tally.get(layer)?.filter(line => passesWithin(line, sx, sy, width * cam.s / 2)).length).toBeGreaterThanOrEqual(3);
  }
  const removed = imageScene(pic, { ...base, imagePins: [park, football] });
  expect(removed.town.pools).not.toContainEqual(water);
});

test('a standalone football pin draws a small-sided pitch where the larger pitch has no room', () => {
  const pic = fixturePicture('logo'), pin = newPin('football', []);
  const base = selectPicture(toImageMode(DEFAULT_SETTINGS), pic);
  const { scene, cam, tally } = drawImage({ ...base, imagePins: [pin] }, pic);
  expect(scene.pins?.[pin.id]).toBe(true);
  const site = scene.town.landuse.find(a => a.sitePin === pin.id)!;
  const r = bestRect(site.shape[0].pts).rect!;
  expect(r.L).toBeCloseTo(42);
  expect(r.w).toBeCloseTo(28);
  const sx = cam.sx(r.cx, r.cy), sy = cam.sy(r.cx, r.cy, 0);
  expect(tally.get('ground/pitches/soccer')?.filter(line => passesWithin(line, sx, sy, r.w * cam.s / 2)).length).toBeGreaterThanOrEqual(3);
});
