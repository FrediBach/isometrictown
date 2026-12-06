/**
 * Places of work and transport in image mode, as pins and as the town's own (§17 of
 * docs/plans/image-auto-placement.md): farms, quarries, harbours, the village station and
 * factory chimneys.
 */
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { imageScene, plausibility } from '@/image';
import { containsSite } from '@/image-check';
import { newPin, type ImagePin, type PinKindId } from '@/image-pins';
import { settlementNear, sitesOf } from '@/image-siting';
import { fitImage, toSheet } from '@/image-fit';
import { DEFAULT_SETTINGS, type Settings } from '@/settings';
import { drawImage, passesWithin } from '../support/draw';
import { PICTURES } from '../support/pictures';

const gradient = PICTURES.gradient();
const stripes = PICTURES.stripes();
const disc = PICTURES.disc();
const settings = (pic: ReturnType<typeof PICTURES.gradient>, more: Partial<Settings> = {}): Settings =>
  ({ ...structuredClone(DEFAULT_SETTINGS), source: 'image', image: pic.id, imageName: pic.name, scale: 2500, tilt: 40, power: false, sheet: 'a3', ...more });
const pin = (kind: PinKindId, x: number, y: number, more: Partial<ImagePin> = {}): ImagePin => ({ ...newPin(kind, [], x, y), ...more });
/** Where a pin lands on the ground. */
function ground(s: ReturnType<typeof imageScene>, p: ImagePin, pic: ReturnType<typeof PICTURES.gradient>): [number, number] {
  const fit = fitImage(s.cam.rect, pic.w, pic.h, s.set.imageFit, s.set.imageFocus);
  return s.cam.ground(...toSheet(fit, p.x * pic.w, p.y * pic.h));
}

beforeAll(() => {
  vi.stubGlobal('fetch', (input: unknown) => {
    throw new Error(`Image mode fetched ${String(input)}`);
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

describe('harbours', () => {
  test('a harbour pin lays jetties out from the shore nearest it, reached from a street, with boats moored alongside', () => {
    // Where the gradient's river runs past a village, at Amenities 0 so the pin's is the only harbour.
    const p = pin('harbour', 0.2, 0.49);
    const d = drawImage(settings(gradient, { imageAmenities: 0, imagePins: [p] }), gradient);
    const town = d.scene.town;
    expect(d.scene.pins).toEqual({ [p.id]: true });
    const [gx, gy] = ground(d.scene, p, gradient);
    const harbour = town.pois.find((q) => q.cls === 'harbor')!;
    expect(Math.hypot(harbour.x - gx, harbour.y - gy)).toBeLessThan(120);
    const jetties = town.ways.filter((w) => w.berths);
    expect(jetties.length).toBeGreaterThan(0);
    for (const j of jetties) {
      // Each runs out over open water from the shore.
      const [, , bx, by] = j.pts;
      expect(town.water.some((w) => containsSite(w, [bx - 1, by - 1, bx + 1, by - 1, bx + 1, by + 1, bx - 1, by + 1]))).toBe(true);
    }
    // A footway comes down to the quay from a street.
    expect(town.ways.some((w) => w.kind === 'path' && !w.berths && Math.hypot(w.pts.at(-2)! - jetties[0].pts[0], w.pts.at(-1)! - jetties[0].pts[1]) < 1)).toBe(true);
    // Boats lie alongside the jetties.
    const [jx, jy] = [(jetties[0].pts[0] + jetties[0].pts[2]) / 2, (jetties[0].pts[1] + jetties[0].pts[3]) / 2];
    expect(d.tally.get('life:moorings')?.filter((l) => passesWithin(l, d.cam.sx(jx, jy), d.cam.sy(jx, jy, 0), 20 * d.cam.s)).length).toBeGreaterThan(0);
    expect(plausibility(town)).toEqual([]);
  });

  test('the town builds a harbour where a village meets open water, and none at Amenities 0', () => {
    expect(sitesOf(imageScene(gradient, settings(gradient)).town).harbour?.length).toBeGreaterThan(0);
    expect(sitesOf(imageScene(gradient, settings(gradient, { imageAmenities: 0 })).town).harbour).toBeUndefined();
  });

  test('a harbour pin far from open water says it has no room', () => {
    const p = pin('harbour', 0.8, 0.7);
    expect(imageScene(gradient, settings(gradient, { imagePins: [p] })).pins).toEqual({ [p.id]: false });
  });
});

describe('the village station', () => {
  test('a station pin moves the village line’s one station near it', () => {
    const own = imageScene(gradient, settings(gradient)).town.pois.filter((q) => q.cls === 'railway' && q.sub === 'station');
    expect(own).toHaveLength(1);
    const p = pin('station', 0.2, 0.3);
    const s = imageScene(gradient, settings(gradient, { imagePins: [p] }));
    expect(s.pins).toEqual({ [p.id]: true });
    expect(s.stationAttempts).toMatchObject([{ status: 'placed', pinId: p.id }]);
    const stations = s.town.pois.filter((q) => q.cls === 'railway' && q.sub === 'station');
    expect(stations).toHaveLength(1);
    const [gx, gy] = ground(s, p, gradient);
    expect(Math.hypot(stations[0].x - gx, stations[0].y - gy)).toBeLessThan(120);
    expect(Math.hypot(stations[0].x - own[0].x, stations[0].y - own[0].y)).toBeGreaterThan(200);
  });
});

describe('quarries', () => {
  test('a quarry pin on a meadow pin cuts a pit there, reached from the nearest road or track', () => {
    const meadow = pin('meadow', 0.1, 0.5, { r: 0.12 }), p = pin('quarry', 0.1, 0.5, { id: 'q1' });
    const s = imageScene(disc, settings(disc, { imagePins: [meadow, p] }));
    expect(s.pins).toEqual({ [meadow.id]: true, [p.id]: true });
    const [gx, gy] = ground(s, p, disc);
    const pit = s.town.landuse.find((a) => a.cls === 'quarry' && Math.hypot(a.quarryAccess![0] - gx, a.quarryAccess![1] - gy) < 300)!;
    expect(pit).toBeDefined();
    // Its mouth opens onto a road or track.
    const [mx, my] = pit.quarryAccess!;
    expect(s.town.ways.some((w) => (w.kind === 'road' || w.cls === 'track') && w.pts.some((_, k) => k % 2 === 0 && Math.hypot(w.pts[k] - mx, w.pts[k + 1] - my) < 400))).toBe(true);
    expect(plausibility(s.town)).toEqual([]);
  });
});

describe('farms', () => {
  // Stripes at 1:8000 have open land on either side of the town.
  const at = (style: Settings['style'], more: Partial<Settings> = {}) => imageScene(stripes, settings(stripes, { scale: 8000, style, ...more }));
  const farms = (s: ReturnType<typeof imageScene>) => {
    const [x0, y0, x1, y1] = s.cam.rect;
    return (sitesOf(s.town).farm ?? []).filter(([x, y]) => s.cam.sx(x, y) >= x0 && s.cam.sx(x, y) < x1 && s.cam.sy(x, y, 0) >= y0 && s.cam.sy(x, y, 0) < y1);
  };

  test('farms stand out on their own land where farmers live on it, and round the village where they live in it', () => {
    // The disc at 1:8000 is a village in wide meadow.
    const village = (style: Settings['style']) => imageScene(disc, settings(disc, { scale: 8000, style }));
    /** How far each farm stands from the village's built land, m, in steps of 25. */
    const apart = (s: ReturnType<typeof imageScene>) => farms(s).map(([x, y]) => {
      let r = 0;
      while (r < 1000 && !settlementNear(s.homes!, x, y, r)) r += 25;
      return r;
    });
    const british = apart(village('british')), central = apart(village('central'));
    expect(british.length).toBeGreaterThan(3);
    expect(central.length).toBeGreaterThan(3);
    expect(central.every((d) => d <= 100)).toBe(true);
    expect(british.filter((d) => d > 200).length).toBeGreaterThan(british.length / 3);
    expect(plausibility(village('british').town)).toEqual([]);
  });

  test('Amenities sets how many, from none to well beyond the old roll', () => {
    expect(farms(at('central', { imageAmenities: 0 }))).toHaveLength(0);
    // The old roll put up 58 barns here; the top of the slider reaches about as many.
    expect(farms(at('central', { imageAmenities: 2 })).length).toBeGreaterThan(40);
  });

  test('a farm pin puts a barn in its yard beside a road or track near it', () => {
    const p = pin('farm', 0.2, 0.3);
    const s = at('central', { imageAmenities: 0, imagePins: [p] });
    expect(s.pins).toEqual({ [p.id]: true });
    const [gx, gy] = ground(s, p, stripes);
    const [[x, y]] = farms(s);
    expect(Math.hypot(x - gx, y - gy)).toBeLessThan(120);
    expect(s.town.landuse.some((a) => a.cls === 'farmyard')).toBe(true);
  });
});

describe('factory chimneys', () => {
  // The gradient at 1:8000 has works districts of large halls.
  const base = settings(gradient, { scale: 8000 });
  const own = imageScene(gradient, base);

  test('a share of the large halls have a stack, which the drawing puts up, and none at Amenities 0', () => {
    const stacked = own.town.buildings.filter((b) => b.stack);
    expect(stacked.length).toBeGreaterThan(0);
    expect(own.town.buildings.filter((b) => b.stack === false).length).toBeGreaterThan(stacked.length);
    expect(imageScene(gradient, { ...base, imageAmenities: 0 }).town.buildings.some((b) => b.stack)).toBe(false);
  });

  test('a chimney pin puts a stack on the hall nearest it, and Pin it keeps the town’s own where it stands', () => {
    const site = own.sites!.find((s) => s.kind === 'chimney')!;
    const p = pin('chimney', site.x, site.y);
    const d = drawImage({ ...base, imageAmenities: 0, imagePins: [p] }, gradient);
    expect(d.scene.pins).toEqual({ [p.id]: true });
    const stacked = d.scene.town.buildings.filter((b) => b.stack);
    expect(stacked).toHaveLength(1);
    expect((d.tally.get('streets:chimneys') ?? []).length).toBeGreaterThan(0);
  });
});

describe('the town’s places of work and transport in the pin panel', () => {
  test('each is listed, and Pin it keeps it where it stands', () => {
    for (const [pic, scale, kinds, style] of [[gradient, 8000, ['station', 'farm'], 'central'], [gradient, 2500, ['harbour'], 'central'], [disc, 8000, ['airfield'], 'american']] as const) {
      const base = settings(pic, { scale, style });
      const plain = imageScene(pic, base);
      const pins = kinds.map((k) => {
        const site = plain.sites!.find((s) => s.kind === k)!;
        expect(site, k).toBeDefined();
        return pin(k, site.x, site.y, { id: `p${k}` });
      });
      const pinned = imageScene(pic, { ...base, imagePins: pins });
      for (const p of pins) {
        expect(pinned.pins![p.id], p.kind).toBe(true);
        expect(pinned.sites!.some((s) => s.kind === p.kind && Math.hypot(s.x - p.x, s.y - p.y) < 0.01), p.kind).toBe(false);
      }
    }
  });
});

describe('airfields', () => {
  // The disc at 1:8000 is a village in wide meadow, with room for a runway.
  const base = settings(disc, { scale: 8000 });

  test('an airfield pin lays out a runway, an apron with hangars and a road from the nearest street, on ground of its own', () => {
    const p = pin('airfield', 0.15, 0.3);
    const s = imageScene(disc, { ...base, imageAmenities: 0, imagePins: [p] });
    expect(s.pins).toEqual({ [p.id]: true });
    const town = s.town;
    expect(town.runways.map((w) => w.cls).sort()).toEqual(['runway', 'taxiway']);
    expect(town.aprons).toHaveLength(1);
    expect(town.airports).toHaveLength(1);
    const ground = town.landuse.find((a) => a.cls === 'airfield')!;
    expect(ground.sitePin).toBe(p.id);
    // The runway and apron lie on the airfield's ground, with its hangars behind the apron.
    const runway = town.runways.find((w) => w.cls === 'runway')!;
    expect(containsSite(ground.shape, town.aprons[0][0].pts)).toBe(true);
    expect(pointIn(ground.shape[0].pts, runway.pts[0], runway.pts[1]) && pointIn(ground.shape[0].pts, runway.pts[2], runway.pts[3])).toBe(true);
    const [field] = town.airports;
    const hangars = town.tagged.filter((t) => t.building === 'industrial' && Math.hypot(t.x - field.x, t.y - field.y) < 60);
    expect(hangars.length).toBeGreaterThanOrEqual(2);
    expect(town.ways.filter((w) => w.kind === 'road' && w.pts.length && pointIn(ground.shape[0].pts, w.pts[0], w.pts[1])).length).toBe(1);
    expect(town.ways.some((w) => w.kind === 'road' && w.cls !== 'service' && crosses(w.pts, ground.shape[0].pts))).toBe(false);
    expect(plausibility(town)).toEqual([]);
  });

  test('the town builds its own where it serves enough homes for the style, and none at Amenities 0', () => {
    expect(imageScene(disc, { ...base, style: 'american' }).town.airports).toHaveLength(1);
    expect(imageScene(disc, { ...base, style: 'american', imageAmenities: 0 }).town.airports).toHaveLength(0);
    expect(imageScene(disc, { ...base, style: 'eastAsian' }).town.airports).toHaveLength(0);
  });
});

describe('ferries', () => {
  // A pinned lake about 280 m across in the gradient's town.
  const lake = pin('water', 0.6, 0.5, { r: 0.2, id: 'lake' });

  test('a ferry pin, on the water or a bank, gets a crossing through it between piers reached from streets', () => {
    for (const [x, y] of [[0.6, 0.5], [0.6, 0.31]]) {
      const p = pin('ferry', x, y, { id: 'f1' });
      const s = imageScene(gradient, settings(gradient, { imagePins: [lake, p] }));
      expect(s.pins).toEqual({ lake: true, f1: true });
      expect(s.town.ferries).toHaveLength(1);
      const [ax, ay, bx, by] = s.town.ferries[0];
      const [gx, gy] = ground(s, p, gradient);
      expect(toSegment(gx, gy, ax, ay, bx, by)).toBeLessThan(120);
      expect(s.town.ways.filter((w) => w.sub === 'pier' && !w.berths)).toHaveLength(2);
    }
  });

  test('a ferry pin far from water says it has no room', () => {
    const p = pin('ferry', 0.15, 0.2, { id: 'f1' });
    expect(imageScene(gradient, settings(gradient, { imagePins: [lake, p] })).pins).toEqual({ lake: true, f1: false });
  });
});

describe('village barns', () => {
  const village = (style: Settings['style'], more: Partial<Settings> = {}) => imageScene(disc, settings(disc, { style, ...more })).town;
  const barns = (town: ReturnType<typeof village>) => town.tagged.filter((t) => t.building === 'farm_auxiliary');

  test('farm villages have barns behind their houses, far more where farmers live in the village, none at Amenities 0', () => {
    const central = village('central');
    expect(barns(central).length).toBeGreaterThan(3 * Math.max(1, barns(village('british')).length));
    expect(barns(village('central', { imageAmenities: 0 }))).toHaveLength(0);
    // Each stands back from the street, behind the houses along it.
    for (const b of barns(central)) {
      const d = Math.min(...central.ways.filter((w) => w.kind === 'road').map((w) => distanceTo(w.pts, b.x, b.y)));
      expect(d).toBeGreaterThan(12);
    }
    expect(plausibility(central)).toEqual([]);
  });
});

function pointIn(ring: number[], x: number, y: number): boolean {
  let inside = false;
  for (let a = 0, b = ring.length - 2; a < ring.length; b = a, a += 2)
    if ((ring[a + 1] > y) !== (ring[b + 1] > y) && x < ((ring[b] - ring[a]) * (y - ring[a + 1])) / (ring[b + 1] - ring[a + 1]) + ring[a]) inside = !inside;
  return inside;
}

function toSegment(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(ax + dx * t - x, ay + dy * t - y);
}

function distanceTo(pts: number[], x: number, y: number): number {
  let d = Infinity;
  for (let k = 2; k < pts.length; k += 2) d = Math.min(d, toSegment(x, y, pts[k - 2], pts[k - 1], pts[k], pts[k + 1]));
  return d;
}

/** Whether a polyline passes through a ring's inside. */
function crosses(pts: number[], ring: number[]): boolean {
  for (let k = 2; k < pts.length; k += 2)
    for (let t = 0; t <= 1; t += 0.05) if (pointIn(ring, pts[k - 2] + (pts[k] - pts[k - 2]) * t, pts[k - 1] + (pts[k + 1] - pts[k - 1]) * t)) return true;
  return false;
}
