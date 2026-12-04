/**
 * The town's own sites in image mode (docs/plans/image-auto-placement.md): what it provides of
 * itself, how Amenities and masks set that, and how pins count among it.
 */
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { imageScene, plausibility } from '@/image';
import { newPin, type ImagePin, type PinKindId } from '@/image-pins';
import { sitesOf } from '@/image-siting';
import { toSheet, fitImage } from '@/image-fit';
import type { ImageMask } from '@/image-masks';
import { DEFAULT_SETTINGS, type Settings } from '@/settings';
import { PICTURES } from '../support/pictures';

const pic = PICTURES.gradient();
const base: Settings = { ...structuredClone(DEFAULT_SETTINGS), source: 'image', image: pic.id, imageName: pic.name, scale: 2500, tilt: 40, power: false, sheet: 'a3' };
const pin = (kind: PinKindId, x: number, y: number, more: Partial<ImagePin> = {}): ImagePin => ({ ...newPin(kind, [], x, y), ...more });
/** Kinds the town provides of its own accord, as Amenities sets them; street controls follow the learnt rates instead. */
const FACILITIES: PinKindId[] = ['worship', 'townhall', 'school', 'hospital', 'fire', 'cemetery', 'castle', 'parking', 'shop', 'bus', 'fuel', 'campsite', 'playground', 'football', 'tennis', 'basketball', 'track', 'pool'];
/** How many of each facility the town has where it shows. */
function facilities(s: ReturnType<typeof imageScene>): Partial<Record<PinKindId, [number, number][]>> {
  const [x0, y0, x1, y1] = s.cam.rect;
  const all = sitesOf(s.town);
  const out: Partial<Record<PinKindId, [number, number][]>> = {};
  for (const k of FACILITIES) {
    const shown = (all[k] ?? []).filter(([x, y]) => {
      const sx = s.cam.sx(x, y), sy = s.cam.sy(x, y, 0);
      return sx >= x0 && sx < x1 && sy >= y0 && sy < y1;
    });
    if (shown.length) out[k] = shown;
  }
  return out;
}
const count = (f: ReturnType<typeof facilities>, k: PinKindId) => f[k]?.length ?? 0;

beforeAll(() => {
  vi.stubGlobal('fetch', (input: unknown) => {
    throw new Error(`Image mode fetched ${String(input)}`);
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

describe("the town's own sites", () => {
  const plain = imageScene(pic, base);
  const own = facilities(plain);

  test('a town provides civic buildings of its own, plausibly placed', () => {
    for (const k of ['worship', 'townhall', 'school', 'fire'] as const) expect(count(own, k), k).toBeGreaterThan(0);
    expect(count(own, 'townhall')).toBeLessThanOrEqual(plain.homes!.settlements.filter((s) => s.rank >= 1).length);
    expect(plausibility(plain.town)).toEqual([]);
  });

  test('a fire station has an apron of open ground before its doors for its engines', () => {
    const station = plain.town.pois.find((p) => p.cls === 'fire_station')!;
    const i = plain.town.tagged.findIndex((t) => Math.hypot(t.x - station.x, t.y - station.y) < 1);
    const ring = plain.town.buildings[i].shape[0].pts;
    // Some side of the station looks onto a street across ground no building stands on.
    let open = false;
    for (let a = 0, b = ring.length - 2; a < ring.length && !open; b = a, a += 2) {
      const mx = (ring[a] + ring[b]) / 2, my = (ring[a + 1] + ring[b + 1]) / 2;
      const dx = ring[a] - ring[b], dy = ring[a + 1] - ring[b + 1], len = Math.hypot(dx, dy);
      const nx = dy / len, ny = -dx / len;
      const clear = [2, 5, 8, 11].every((d) => !plain.town.buildings.some((o) => o !== plain.town.buildings[i] && pointIn(o.shape[0].pts, mx + nx * d, my + ny * d)));
      const road = plain.town.ways.some((w) => w.kind === 'road' && near(w.pts, mx + nx * 14, my + ny * 14, w.width / 2 + 4));
      open = clear && road;
    }
    expect(open).toBe(true);
  });

  test('at Amenities 0 the town has only what the pins ask for', () => {
    const school = pin('school', 0.7, 0.5);
    const s = imageScene(pic, { ...base, imageAmenities: 0, imagePins: [school] });
    expect(s.pins).toEqual({ [school.id]: true });
    expect(Object.keys(facilities(s))).toEqual(['school']);
    expect(count(facilities(s), 'school')).toBe(1);
  });

  test('a mask at Amenities 0 clears its own part of the picture, and only that', () => {
    const mask: ImageMask = { id: 'm1', shape: 'rect', pts: [0.5, 0.5, 0.25, 0.4], angle: 0, round: 0, feather: 0, amount: 1, invert: false, off: false, values: { imageAmenities: 0 } };
    const s = imageScene(pic, { ...base, imageMasks: [mask] });
    expect(s.masks).toBeDefined();
    // Nothing of the town's own stands under the mask; outside it, the town still provides.
    const fit = fitImage(s.cam.rect, pic.w, pic.h, s.set.imageFit, s.set.imageFocus);
    const [ax, ay] = toSheet(fit, 0, 0), [bx, by] = toSheet(fit, pic.w, pic.h);
    const inside = (x: number, y: number) => {
      const u = (s.cam.sx(x, y) - ax) / (bx - ax), v = (s.cam.sy(x, y, 0) - ay) / (by - ay);
      return Math.abs(u - 0.5) < 0.25 && Math.abs(v - 0.5) < 0.4;
    };
    const f = facilities(s);
    expect(FACILITIES.some((k) => (f[k] ?? []).some(([x, y]) => inside(x, y)))).toBe(false);
    expect(count(f, 'worship')).toBeGreaterThan(0);
  });

  test('more Amenities give more of each, and fewer give fewer', () => {
    const more = facilities(imageScene(pic, { ...base, imageAmenities: 2 }));
    const fewer = facilities(imageScene(pic, { ...base, imageAmenities: 0.3 }));
    for (const k of ['worship', 'school', 'fire'] as const) {
      expect(count(more, k), k).toBeGreaterThanOrEqual(count(own, k));
      expect(count(fewer, k), k).toBeLessThanOrEqual(count(own, k));
    }
    expect(count(more, 'school') + count(more, 'worship')).toBeGreaterThan(count(own, 'school') + count(own, 'worship'));
  });

  test('a pinned school serves its neighbourhood, so the town puts none of its own beside it', () => {
    const [x, y] = own.school![0];
    // A pin where the town's own first school stands, as the panel's Pin it would make.
    const fit = fitImage(plain.cam.rect, pic.w, pic.h, plain.set.imageFit, plain.set.imageFocus);
    const [ax, ay] = toSheet(fit, 0, 0), [bx, by] = toSheet(fit, pic.w, pic.h);
    const p = pin('school', (plain.cam.sx(x, y) - ax) / (bx - ax), (plain.cam.sy(x, y, 0) - ay) / (by - ay));
    const s = imageScene(pic, { ...base, imagePins: [p] });
    expect(s.pins).toEqual({ [p.id]: true });
    const schools = facilities(s).school!;
    for (const [a, b] of schools) for (const [c, d] of schools) if (a !== c || b !== d) expect(Math.hypot(a - c, b - d)).toBeGreaterThan(300);
  });
});

describe("the town's own recreation", () => {
  const plain = imageScene(pic, base);
  const own = facilities(plain);

  test('a town has a sports ground and a tennis club, set aside before the houses', () => {
    expect(count(own, 'football')).toBeGreaterThan(0);
    expect(count(own, 'tennis')).toBeGreaterThanOrEqual(2);
    const reserved = plain.town.landuse.filter((a) => a.reserved && a.cls === 'pitch');
    expect(reserved.length).toBeGreaterThan(0);
    for (const a of reserved) expect(plain.town.buildings.some((b) => pointIn(a.shape[0].pts, ...centreOf(b.shape[0].pts)))).toBe(false);
  });

  test("a tennis club's courts lie side by side", () => {
    const courts = own.tennis!;
    // Every court has a neighbour one court's width away.
    for (const [x, y] of courts) expect(courts.some(([a, b]) => (a !== x || b !== y) && Math.hypot(a - x, b - y) < 16)).toBe(true);
  });

  test('at street scale the homes have playgrounds within a short walk', () => {
    const near = imageScene(pic, { ...base, scale: 1000 });
    expect(count(facilities(near), 'playground')).toBeGreaterThan(0);
    // Too small to show at 1:2500, the town lays none out of its own.
    expect(plain.town.landuse.some((a) => a.cls === 'playground' && a.reserved)).toBe(false);
    expect(plausibility(near.town)).toEqual([]);
  });
});

describe("the town's own stops, stations and car parks", () => {
  const plain = imageScene(pic, base);
  const own = facilities(plain);

  test('bus stops come in pairs, one on each side of the street', () => {
    const stops = own.bus!;
    expect(stops.length).toBeGreaterThanOrEqual(4);
    for (const [x, y] of stops) expect(stops.some(([a, b]) => (a !== x || b !== y) && Math.hypot(a - x, b - y) < 30)).toBe(true);
  });

  test('a town has petrol stations and car parks beside the places people drive to', () => {
    expect(count(own, 'fuel')).toBeGreaterThan(0);
    expect(count(own, 'parking')).toBeGreaterThan(0);
    expect(plausibility(plain.town)).toEqual([]);
  });

  test('people cross at a school gate and beside a bus stop', () => {
    const crossings = plain.town.controls!.crossings;
    const near = ([x, y]: [number, number], d: number) => crossings.some((c) => Math.hypot(c.x - x, c.y - y) < d);
    expect(own.school!.some((p) => near(p, 50))).toBe(true);
    expect(own.bus!.some((p) => near(p, 30))).toBe(true);
  });
});

function centreOf(ring: number[]): [number, number] {
  let x = 0, y = 0;
  for (let k = 0; k < ring.length; k += 2) {
    x += ring[k];
    y += ring[k + 1];
  }
  return [(2 * x) / ring.length, (2 * y) / ring.length];
}

function pointIn(ring: number[], x: number, y: number): boolean {
  let inside = false;
  for (let a = 0, b = ring.length - 2; a < ring.length; b = a, a += 2)
    if ((ring[a + 1] > y) !== (ring[b + 1] > y) && x < ((ring[b] - ring[a]) * (y - ring[a + 1])) / (ring[b + 1] - ring[a + 1]) + ring[a]) inside = !inside;
  return inside;
}

function near(pts: number[], x: number, y: number, d: number): boolean {
  for (let k = 2; k < pts.length; k += 2) {
    const ax = pts[k - 2], ay = pts[k - 1], dx = pts[k] - ax, dy = pts[k + 1] - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(ax + dx * t - x, ay + dy * t - y) < d) return true;
  }
  return false;
}
