/**
 * The town's own sites in image mode (docs/plans/image-auto-placement.md): what it provides of
 * itself, how Amenities and masks set that, and how pins count among it.
 */
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { imageScene, plausibility } from '@/image';
import { newPin, type ImagePin, type PinKindId } from '@/image-pins';
import { sitesOf } from '@/image-siting';
import { toImage, toSheet, fitImage } from '@/image-fit';
import type { ImageMask } from '@/image-masks';
import { DEFAULT_SETTINGS, type Settings } from '@/settings';
import { paint, PICTURES } from '../support/pictures';
import { ringArea } from '@/geo';
import { LABELS } from '@/image-tone';

const pic = PICTURES.gradient();
const base: Settings = { ...structuredClone(DEFAULT_SETTINGS), source: 'image', image: pic.id, imageName: pic.name, scale: 2500, tilt: 40, power: false, sheet: 'a3' };
const pin = (kind: PinKindId, x: number, y: number, more: Partial<ImagePin> = {}): ImagePin => ({ ...newPin(kind, [], x, y), ...more });
/** Kinds the town provides of its own accord, as Amenities sets them; street controls follow the learnt rates instead, and quarries, ferries and the station the land. */
const FACILITIES: PinKindId[] = ['worship', 'townhall', 'school', 'hospital', 'fire', 'cemetery', 'castle', 'fountain', 'statue', 'parking', 'shop', 'bus', 'fuel', 'campsite', 'playground', 'football', 'tennis', 'basketball', 'track', 'pool', 'harbour', 'farm', 'chimney', 'airfield'];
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

  test('fitted residential frontages lie on their block lot or beside their recorded street', () => {
    const tags = plain.town.tagged.filter(t => t.homeFront && ['house', 'terrace', 'apartments'].includes(t.building ?? ''));
    const lots = plain.blocks.flatMap(b => b.lots.map(l => l.o));
    const onLots = tags.filter(t => !t.homeStreetPoint).slice(0, 10);
    const onStreets = tags.filter(t => t.homeStreetPoint).slice(0, 10);
    expect(onLots.length).toBeGreaterThan(0);
    expect(onStreets.length).toBeGreaterThan(0);
    for (const tag of onLots) expect(lots.some(o => near(o, ...tag.homeFront!, 1e-6))).toBe(true);
    for (const tag of onStreets) {
      const [x, y] = tag.homeStreetPoint!, [fx, fy] = tag.homeFront!;
      expect(plain.town.ways.some(w => w.kind === 'road' && near(w.pts, x, y, 1e-6) && Math.hypot(x - fx, y - fy) >= w.width / 2 - 1e-6)).toBe(true);
    }
  });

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

  test('the car park beside a reserved school leaves both schools on the stripes open', () => {
    const stripes = PICTURES.stripes();
    const scene = imageScene(stripes, { ...base, image: stripes.id, imageName: stripes.name });
    expect(scene.town.buildings.filter(b => b.school)).toHaveLength(2);
    expect(scene.schoolCatchments.map(c => c.homes)).toEqual([1500, expect.closeTo(1410.57, 1)]);
    expect(scene.town.landuse.filter(a => a.cls === 'school')).toHaveLength(2);
    expect(plausibility(scene.town)).toEqual([]);
  });

  test('at Amenities 0 the town has only what the pins ask for', () => {
    const school = pin('school', 0.7, 0.5);
    const s = imageScene(pic, { ...base, imageAmenities: 0, imagePins: [school] });
    expect(s.pins).toEqual({ [school.id]: true });
    expect(Object.keys(facilities(s))).toEqual(['school']);
    expect(count(facilities(s), 'school')).toBe(1);
    expect(s.town.buildings.filter(b => b.school).map(b => b.school!.pinId)).toEqual([school.id]);
    expect(s.schoolCatchments).toHaveLength(1);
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

describe("the town's own sites in the pin panel", () => {
  const plain = imageScene(pic, base);

  test('the scene lists them by kind, on the picture, and Pin it keeps one where it stands', () => {
    const sites = plain.sites!;
    expect(sites.length).toBeGreaterThan(10);
    for (const s of sites) {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(1);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeLessThanOrEqual(1);
    }
    const school = sites.find((s) => s.kind === 'school')!;
    const pitch = sites.find((s) => s.kind === 'football')!;
    const pins = [pin(school.kind, school.x, school.y), pin(pitch.kind, pitch.x, pitch.y)];
    const pinned = imageScene(pic, { ...base, imagePins: pins });
    // The town makes each pin, and lists no site of its own of that kind where it stands.
    expect(pinned.pins).toEqual({ [pins[0].id]: true, [pins[1].id]: true });
    for (const p of [school, pitch]) expect(pinned.sites!.some((s) => s.kind === p.kind && Math.hypot(s.x - p.x, s.y - p.y) < 0.01)).toBe(false);
    // The pinned school stands where the town's own stood, give or take a lot.
    const fit = fitImage(pinned.cam.rect, pic.w, pic.h, pinned.set.imageFit, pinned.set.imageFocus);
    const [sx, sy] = toSheet(fit, school.x * pic.w, school.y * pic.h);
    const [gx, gy] = pinned.cam.ground(sx, sy);
    expect(pinned.town.tagged.some((t) => t.building === 'school' && Math.hypot(t.x - gx, t.y - gy) < 60)).toBe(true);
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

  test.each([
    ['fuel', 'gradient', 8000, 1, 800, 2],
    ['cemetery', 'stripes', 5000, 1, 1500, 1],
    ['cemetery', 'stripes', 5000, 2, 1500 / Math.sqrt(8), 2],
  ] as const)('%s spacing holds at the fitted sites, including a pinned site', (kind, picture, scale, imageAmenities, spacing, minimum) => {
    const image = PICTURES[picture]();
    const set = { ...base, image: image.id, imageName: image.name, scale, imageAmenities };
    const scene = imageScene(image, set);
    const centres = ({ town }: typeof scene) => kind === 'fuel'
      ? town.pois.filter(p => p.cls === 'fuel').map(p => [p.x, p.y])
      : town.landuse.filter(a => a.cls === 'cemetery' && (a.reserved || a.sitePin)).map(a => centreOf(a.shape[0].pts));
    const [x, y] = centres(scene)[0];
    const fit = fitImage(scene.cam.rect, image.w, image.h, set.imageFit, set.imageFocus);
    const [px, py] = toImage(fit, scene.cam.sx(x, y), scene.cam.sy(x, y, 0));
    const p = pin(kind, px / image.w, py / image.h);
    const pinned = imageScene(image, { ...set, imagePins: [p] });
    expect(pinned.pins?.[p.id]).toBe(true);
    for (const points of [centres(scene), centres(pinned)]) {
      expect(points.length).toBeGreaterThanOrEqual(minimum);
      for (const [i, [x, y]] of points.entries()) {
        for (const [a, b] of points.slice(i + 1)) expect(Math.hypot(x - a, y - b)).toBeGreaterThanOrEqual(spacing);
      }
    }
  });

  test('people cross at a school gate and beside a bus stop', () => {
    const crossings = plain.town.controls!.crossings;
    const near = ([x, y]: [number, number], d: number) => crossings.some((c) => Math.hypot(c.x - x, c.y - y) < d);
    const approaches = plain.town.controls!.schoolApproaches!;
    expect(approaches).toHaveLength(plain.town.buildings.filter(b => b.school).length);
    const added = approaches.filter(a => a.outcome === 'added');
    expect(added.length).toBeGreaterThan(0);
    for (const a of added) {
      const [x, y] = a.streetPoint!;
      expect(crossings).toContainEqual({ x, y, kind: 'zebra', requestedAt: a.from });
      expect(plain.town.buildings.some(b => {
        const gate = b.school?.host === 'lot' ? b.school.gate : b.school?.entrance;
        return gate && gate[0] === a.from![0] && gate[1] === a.from![1];
      })).toBe(true);
    }
    expect(own.bus!.some((p) => near(p, 30))).toBe(true);
  });
});

describe("the picture's playing fields", () => {
  const fields = PICTURES.fields();
  const at = (likeness: number) => imageScene(fields, { ...base, image: fields.id, imageName: fields.name, likeness });
  /** The pale rectangles the picture shows: middle and half size in the picture (0–1), and how far each is turned in its pixels. */
  const RECTS = [[0.6, 0.3, 0.035, 0.022, 0], [0.8, 0.62, 0.035, 0.022, 0.5], [0.56, 0.72, 0.035, 0.022, -0.5]] as const;
  /** The football pitches the town has, with their middles and the way their long sides run on the sheet. */
  const pitches = (s: ReturnType<typeof imageScene>) => s.town.landuse.filter((a) => a.cls === 'pitch' && s.town.pois.some((p) => p.sub === 'football' && pointIn(a.shape[0].pts, p.x, p.y))).map((a) => {
    const q = a.shape[0].pts;
    // The long sides of the ground rectangle, as they show on the sheet.
    const [lx, ly] = Math.hypot(q[2] - q[0], q[3] - q[1]) >= Math.hypot(q[6] - q[0], q[7] - q[1]) ? [q[2], q[3]] : [q[6], q[7]];
    const [x, y] = centreOf(q);
    return { sx: s.cam.sx(x, y), sy: s.cam.sy(x, y, 0), along: Math.atan2(s.cam.sy(lx, ly, 0) - s.cam.sy(q[0], q[1], 0), s.cam.sx(lx, ly) - s.cam.sx(q[0], q[1])) };
  });
  /** Which rectangle, if any, a sheet point lies in, by the picture's own pixels. */
  const inRect = (s: ReturnType<typeof imageScene>, sx: number, sy: number) => {
    const fit = fitImage(s.cam.rect, fields.w, fields.h, s.set.imageFit, s.set.imageFocus);
    const [ax, ay] = toSheet(fit, 0, 0), [bx, by] = toSheet(fit, fields.w, fields.h);
    const u = (sx - ax) / (bx - ax), v = (sy - ay) / (by - ay);
    return RECTS.findIndex(([cu, cv, hu, hv, turn]) => {
      const x = (u - cu) * fields.w, y = (v - cv) * fields.h, c = Math.cos(turn), sn = Math.sin(turn);
      return Math.abs(x * c + y * sn) < hu * fields.w && Math.abs(-x * sn + y * c) < hv * fields.h;
    });
  };

  test('at Likeness 0.6 each pale rectangle gets a pitch lying along it', () => {
    const s = at(0.6);
    const found = pitches(s);
    RECTS.forEach(([, , , , turn], k) => {
      const p = found.find((p) => inRect(s, p.sx, p.sy) === k);
      expect(p, `rectangle ${k}`).toBeDefined();
      // Within 25° of the rectangle's long sides, either way round.
      const d = (((p!.along - turn) % Math.PI) + Math.PI) % Math.PI;
      expect((Math.min(d, Math.PI - d) * 180) / Math.PI, `rectangle ${k}`).toBeLessThan(25);
    });
    expect(plausibility(s.town)).toEqual([]);
  });

  test("at Likeness 0 the picture doesn't place them", () => {
    const s = at(0);
    for (const p of pitches(s)) expect(inRect(s, p.sx, p.sy)).toBe(-1);
  });

  test('each seed lays out ground of its own round them, with a pitch on each still', () => {
    const park = (s: ReturnType<typeof imageScene>) => Array.from(s.zones.label, (l) => l === LABELS.indexOf('park'));
    const one = park(at(0.6));
    const s = imageScene(fields, { ...base, image: fields.id, imageName: fields.name, likeness: 0.6, seed: base.seed + 1 });
    const two = park(s);
    expect(two).toHaveLength(one.length);
    expect(one.filter((p, c) => p !== two[c]).length).toBeGreaterThan(50);
    const found = pitches(s);
    RECTS.forEach((_, k) => expect(found.some((p) => inRect(s, p.sx, p.sy) === k), `rectangle ${k}`).toBe(true));
  });
});

describe("the town's own monuments and keeps", () => {
  const british = imageScene(pic, { ...base, style: 'british' });

  test('long straight streets that end in a T have a monument closing the view, on a square of its own', () => {
    const own = (british.town.squareMonuments ?? []).filter((m) => !m.pin);
    expect(own.length).toBeGreaterThan(0);
    const g = british.streets;
    const arms = new Map<number, typeof g.edges>();
    for (const e of g.edges) for (const v of [e.a, e.b]) arms.set(v, [...(arms.get(v) ?? []), e]);
    const node = (v: number): [number, number] => [g.nodes[2 * v], g.nodes[2 * v + 1]];
    /** How far a street runs straight from a node, through crossroads, roughly. */
    const straight = (v: number, ux: number, uy: number) => {
      let at = v, length = 0;
      for (let steps = 0; steps < 40; steps++) {
        const next = (arms.get(at) ?? []).find((e) => {
          const [x, y] = node(e.a === at ? e.b : e.a), [ax, ay] = node(at), d = Math.hypot(x - ax, y - ay);
          return d > 0 && ((x - ax) * ux + (y - ay) * uy) / d > 0.95;
        });
        if (!next) break;
        const to = next.a === at ? next.b : next.a;
        length += Math.hypot(node(to)[0] - node(at)[0], node(to)[1] - node(at)[1]);
        at = to;
      }
      return length;
    };
    const anchors = [...british.town.pois.filter((p) => p.cls === 'town_hall'), ...british.town.tagged.filter((t) => t.building === 'church')];
    for (const m of own) {
      expect(pointIn(british.town.plazas[m.plaza][0].pts, m.x, m.y)).toBe(true);
      // Across the head of a T from a street running straight away from it for 200 m or more, or beside a town hall or church; its square may stand a little along.
      const view = [...arms.keys()].some((v) => {
        const [x, y] = node(v), d = Math.hypot(m.x - x, m.y - y);
        return arms.get(v)!.length === 3 && d < 90 && straight(v, (x - m.x) / d, (y - m.y) / d) >= 180;
      });
      expect(view || anchors.some((a) => Math.hypot(a.x - m.x, a.y - m.y) < 90)).toBe(true);
    }
    expect(plausibility(british.town)).toEqual([]);
  });

  test('castle keeps stand only in the styles that have castles, and only by old town', () => {
    const keeps = (style: Settings['style']) => imageScene(pic, { ...base, style, imageAmenities: 2 }).town.pois.filter((p) => p.cls === 'castle');
    expect(keeps('american')).toEqual([]);
    expect(keeps('antipodean')).toEqual([]);
    const central = imageScene(pic, { ...base, style: 'central', imageAmenities: 2 });
    const found = central.town.pois.filter((p) => p.cls === 'castle');
    expect(found.length).toBeGreaterThan(0);
    for (const k of found) expect(central.homes!.settlements.some((s) => (s.fabric.old ?? 0) > 0 && Math.hypot(s.x - k.x, s.y - k.y) < 3000)).toBe(true);
  });
});

describe("the town's own ground", () => {
  test('farmland in rows becomes vineyards, their rows running with the picture, where Likeness lets it count', () => {
    // Plain farmland on the left half, rows at a slant on the right, all held as fields by a pin.
    const vines = paint('Vines', (u, v) => (u > 0.5 ? (Math.sin((u * 300 + v * 200 * 0.6) * Math.PI / 2) > 0 ? [80, 110, 50] : [170, 180, 120]) : [125, 145, 80]));
    const field = { ...newPin('field', [], 0.5, 0.5), r: 0.6, feather: 0 };
    const at = (likeness: number) => imageScene(vines, { ...base, image: vines.id, imageName: vines.name, likeness, imagePins: [field] });
    const right = (s: ReturnType<typeof imageScene>) => s.town.cover.filter((a) => ['farmland', 'orchard', 'vineyard'].includes(a.cls) && s.cam.sx(...centreOf(a.shape[0].pts)) > (s.cam.rect[0] + s.cam.rect[2]) / 2);
    const seen = at(0.6), blind = at(0);
    const vineyards = right(seen).filter((a) => a.cls === 'vineyard');
    expect(vineyards.length).toBeGreaterThan(3 * Math.max(1, right(blind).filter((a) => a.cls === 'vineyard').length));
    for (const a of vineyards.filter((a) => a.rows)) {
      const [x, y] = centreOf(a.shape[0].pts), [ux, uy] = a.rows!;
      const sx = seen.cam.sx(x + ux, y + uy) - seen.cam.sx(x, y), sy = seen.cam.sy(x + ux, y + uy, 0) - seen.cam.sy(x, y, 0);
      // Across the stripes' gradient, (1, 0.4) in the picture, within about 20°.
      expect(Math.abs(sx + 0.4 * sy) / Math.hypot(sx, sy) / Math.hypot(1, 0.4)).toBeLessThan(0.35);
    }
    expect(vineyards.some((a) => a.rows)).toBe(true);
  });

  test('stone shows more in the mountains than on the polders, and marsh grows wider in wet countries than dry', () => {
    // At 1:8000, where the gradient has open land wide enough for outcrops.
    const rock = (style: Settings['style']) => imageScene(pic, { ...base, scale: 8000, style }).town.cover.filter((a) => a.cls === 'rock').length;
    expect(rock('alpine')).toBeGreaterThan(2 * Math.max(1, rock('dutch')));
    // The disc at 1:8000 is a lake in meadow.
    const disc = PICTURES.disc();
    const marsh = (style: Settings['style']) => imageScene(disc, { ...base, image: disc.id, imageName: disc.name, scale: 8000, style }).town.cover
      .filter((a) => a.cls === 'wetland').reduce((sum, a) => sum + Math.abs(ringArea(a.shape[0].pts)), 0);
    expect(marsh('dutch')).toBeGreaterThan(1.4 * marsh('central'));
    expect(marsh('arid')).toBeLessThan(0.5 * marsh('central'));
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
