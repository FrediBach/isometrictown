import { expect, test } from 'vitest';
import { imageScene } from '@/image';
import { centre, inShape, overlapsSite } from '@/image-check';
import { newPin } from '@/image-pins';
import { DEFAULT_SETTINGS } from '@/settings';
import { bestRect } from '@/shape';
import { PICTURES } from '../support/pictures';

test('a default park pin fits a full tennis court across its edge when the park itself is too small', () => {
  const pic = PICTURES.gradient(), park = newPin('park', []), court = newPin('tennis', [park]);
  const base = { ...DEFAULT_SETTINGS, source: 'image' as const, image: pic.id, scale: 1000 };
  const plain = imageScene(pic, { ...base, imagePins: [park] });
  const at = plain.cam.ground(plain.cam.cx, plain.cam.cy);
  const host = plain.town.green.find(a => inShape(a, ...at))!;
  expect(bestRect(host[0].pts).rect!.L).toBeLessThan(26);
  const s = imageScene(pic, { ...base, imagePins: [park, court] });
  expect(s.pins).toEqual({ [park.id]: true, [court.id]: true });
  const shape = s.town.landuse.find(a => a.recreationPin === court.id)!.shape;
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
  const site = s.town.landuse.find(a => a.recreationPin === court.id)!.shape[0].pts;
  expect(plain.town.buildings.some(b => overlapsSite(b.shape, site))).toBe(true);
  expect(s.town.buildings.some(b => overlapsSite(b.shape, site))).toBe(false);
  expect(s.town.green.some(a => overlapsSite(a, site))).toBe(false);
  expect(s.town.pois.some(p => p.sub === 'basketball')).toBe(true);
});

test('a court pin cannot displace a pond that covers its entire search area', () => {
  const pic = PICTURES.gradient(), pond = { ...newPin('water', []), r: 0.24 }, court = newPin('tennis', [pond]);
  const s = imageScene(pic, { ...DEFAULT_SETTINGS, source: 'image', image: pic.id, scale: 2500, tilt: 40, imagePins: [pond, court] });
  expect(s.pins).toEqual({ [pond.id]: true, [court.id]: false });
  expect(s.town.landuse.some(a => a.recreationPin === court.id)).toBe(false);
});
