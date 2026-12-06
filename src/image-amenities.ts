/** Civic buildings, parking and neighbourhood amenities for the shared renderer in a fictional town. */
import type { Camera } from './camera';
import { pointInRing, ringArea, toRing } from './geo';
import type { BuildContext, Built } from './image-buildings';
import { lotRing, type Block, type Occupancy } from './image-blocks';
import { toneAt, type Target } from './image-read';
import { centre, containsSite, Footprints, Index, inShape, overlapsSite } from './image-check';
import { labelAt, type Zones } from './image-zones';
import { BUILT, type Label, type SiteLook } from './image-tone';
import { ATTRACTION_HEIGHT, isAttraction, pinReach, pinsAt, type AttractionKind, type PinKindId, type PlacedPin } from './image-pins';
import { choose, Coverage, edgeAt, settlementNear, type Settlement } from './image-siting';
import { fieldGround, fitOf, PLAIN } from './image-cues';
import { bankSite } from './image-bank-sites';
import { pathLength, walk } from './streets';
import { bestRect, corners } from './shape';
import { LOD } from './lod';
import type { Building, Town, Way } from './tiles';

const CIVIC_CANDIDATES = new Set(['apartments', 'terrace', 'industrial', 'warehouse']);
/** Buildings a pinned fire station may not take over. */
const KEEP = new Set(['church', 'mosque', 'temple', 'school', 'civic', 'hospital', 'shed', 'garage']);

/** The town's own amount of amenities where a point stands, 1 where nothing sets it. */
export type Amount = (x: number, y: number) => number;
const one: Amount = () => 1;
/** A spacing between sites of a kind, closer where the town provides more: none at all where it provides nothing. */
export const apart = (d: number, f: number) => (f > 0 ? d / Math.sqrt(f) : Infinity);
/** Whether the town leaves out one of the things it would provide in full, where it provides a share `f` of them; `roll` is that thing's own draw. */
export const leftOut = (roll: number, f: number) => f < 1 && roll >= f;

/** Check the local spacing at a candidate and again where its fitted site stands. */
function roomFor(sites: readonly [number, number][], spacing: number, amount: Amount) {
  return (x: number, y: number) => {
    const radius = apart(spacing, amount(x, y));
    return Number.isFinite(radius) && sites.every(([a, b]) => Math.hypot(x - a, y - b) >= radius);
  };
}

/** Keep enough ground between sites of the same use. */
function catchments() {
  const sites = new Map<string, [number, number][]>();
  return (kind: string, x: number, y: number, radius: number) => {
    const near = sites.get(kind) ?? [];
    if (near.some(([a, b]) => Math.hypot(x - a, y - b) < radius)) return false;
    near.push([x, y]);
    sites.set(kind, near);
    return true;
  };
}

/** Street chapels on plain terraced houses, and pinned fire stations with no site of their own in the nearest building of a size for one, before density changes ordinary houses. */
export function civicSites(town: Built, { vary, style, pins, set, amenity = one, placed }: Pick<BuildContext, 'vary' | 'style' | 'pins' | 'amenity' | 'placed'> & { set: Pick<BuildContext['set'], 'scale'> }): void {
  const spaced = catchments();
  const worship = style.id === 'arid' ? 'mosque' : style.id === 'eastAsian' ? 'temple' : 'church';
  for (const tag of town.tagged) if (tag.building === worship) spaced('worship', tag.x, tag.y, 0);
  // Pinned hospitals have lots of their own (`landmarks()`); the town's own keep clear of them.
  for (const p of town.pois) if (p.cls === 'hospital') spaced('hospital', p.x, p.y, 0);
  // A pinned fire station with no site of its own takes the nearest building of a size for one; the town's own keep clear of it.
  const reach = pinReach(set.scale);
  for (const p of pins ?? []) {
    if (p.kind !== 'fire' || placed?.has(p.id)) continue;
    let best = -1;
    let bd = reach;
    for (let i = 0; i < town.buildings.length; i++) {
      const b = town.buildings[i], tag = town.tagged[i];
      if (b.context || KEEP.has(tag.building ?? '')) continue;
      const area = Math.abs(ringArea(b.shape[0].pts));
      if (area < 100 || area > 1500) continue;
      const d = Math.hypot(tag.x - p.x, tag.y - p.y);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    if (best < 0) continue;
    const tag = town.tagged[best];
    tag.building = 'civic';
    tag.roof = 'flat';
    spaced('fire_station', tag.x, tag.y, 0);
    town.pois.push({ x: tag.x, y: tag.y, cls: 'fire_station', sub: 'fire_station' });
    (town.pinsMade ??= []).push(p.id);
  }
  for (let i = 0; i < town.buildings.length; i++) {
    const b = town.buildings[i], tag = town.tagged[i];
    const { x, y, building } = tag;
    if (b.context || !CIVIC_CANDIDATES.has(building ?? '')) continue;
    const p = b.shape[0].pts;
    if (!pointInRing(x, y, p)) continue;
    const area = ringArea(p);
    // A small street chapel serves rows too narrow to merge into a church precinct.
    const f = amenity(x, y);
    if (building !== 'terrace' || p.length !== 8 || area < 90 || b.h >= 16 || vary(x, y, 14709) >= 0.06 * f || !spaced('worship', x, y, apart(390, f))) continue;
    tag.building = worship;
    tag.roof = undefined;
    b.h = Math.max(10, b.h);
  }
}

const EUROPEAN = new Set(['alpine', 'dutch', 'central', 'nordic', 'british', 'french', 'mediterranean', 'eastern']);
/** Residential uses counted as homes by the image town. */
export const RESIDENTIAL = new Set(['house', 'apartments', 'terrace']);
const PARISH_HOMES = 30;

/** The palest tone behind the projected church, treating transparency as bare paper. */
function churchTone(t: Target, x0: number, y0: number, x1: number, y1: number): number {
  const left = Math.floor((x0 - t.x0) / t.cell), right = Math.floor((x1 - t.x0) / t.cell);
  const top = Math.floor((y0 - t.y0) / t.cell), bottom = Math.floor((y1 - t.y0) / t.cell);
  let lightest = 0;
  for (let j = top; j <= bottom; j++) for (let i = left; i <= right; i++) {
    const k = j * t.W + i;
    if (t.weight[k] < 0.5) return 1;
    lightest = Math.max(lightest, t.tone[k]);
  }
  return lightest;
}

/** Give a visible European settlement a parish church if the finished layout lacks one. */
export function parishChurch(town: Built, { cam, target, style, set, cores, vary, amenity = one }: Pick<BuildContext, 'cam' | 'target' | 'style' | 'set' | 'cores'> & Partial<Pick<BuildContext, 'vary' | 'amenity'>>): Building | undefined {
  if (!EUROPEAN.has(style.id)) return;
  const [left, top, right, bottom] = cam.rect;
  const homes = [];
  for (let i = 0; i < town.buildings.length; i++) {
    const b = town.buildings[i], tag = town.tagged[i];
    if (b.context) continue;
    const sx = cam.sx(tag.x, tag.y), sy = cam.sy(tag.x, tag.y, 0);
    if (sx < left || sx >= right || sy < top || sy >= bottom) continue;
    if (toneAt(target, sx, sy) === null) continue;
    if (tag.building === 'church') return;
    if (RESIDENTIAL.has(tag.building ?? '')) homes.push({ b, tag });
  }
  if (homes.length < PARISH_HOMES) return;

  const candidates = [];
  for (const { b, tag } of homes) {
    const p = b.shape[0].pts;
    if (p.length !== 8 || b.h > 18 || leftOut(vary?.(tag.x, tag.y, 14200) ?? 0, amenity(tag.x, tag.y))) continue;
    const { rect, fill } = bestRect(p);
    if (!rect || fill < 0.95 || rect.w < 6 || rect.w > 16 || rect.L < 10 || rect.L > 36 || rect.L < 1.15 * rect.w) continue;
    // Allow for the nave, belfry and spire whichever end of the church faces the street.
    const towerWidth = Math.max(3.5, rect.w * 0.45);
    const height = Math.max(15, b.h);
    const nave = Math.min(22, height * set.heightScale) + rect.w * 0.6;
    const tip = Math.max(height * set.heightScale, nave + 5 + towerWidth * 0.8) + towerWidth * 2.4;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < p.length; k += 2) {
      const x = cam.sx(p[k], p[k + 1]);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      y0 = Math.min(y0, cam.sy(p[k], p[k + 1], tip));
      y1 = Math.max(y1, cam.sy(p[k], p[k + 1], 0));
    }
    if (x0 < left || x1 >= right || y0 < top || y1 >= bottom) continue;
    const lightest = churchTone(target, x0, y0, x1, y1);
    if (lightest >= 0.88) continue;
    // Prefer a long nave near a town centre, where the steeple fits the image's darker tone.
    const distance = cores.reduce((d, [x, y]) => Math.min(d, Math.hypot(tag.x - x, tag.y - y)), 300);
    const score = lightest + distance / 600 + Math.abs(rect.L - 22) / 45 + (tag.building === 'house' ? 0 : 0.4);
    candidates.push({ b, tag, height, score });
  }
  for (const site of candidates.sort((a, b) => a.score - b.score)) {
    let neighbours = 0;
    for (const { tag } of homes) {
      if (Math.hypot(tag.x - site.tag.x, tag.y - site.tag.y) > 180) continue;
      if (++neighbours === PARISH_HOMES) {
        site.tag.building = 'church';
        site.tag.roof = undefined;
        site.tag.across = undefined;
        site.b.h = site.height;
        return site.b;
      }
    }
  }
}

/** A place people drive to, and the chance the town gives it a car park: a town hall, a hospital, a school, a church. */
export type Anchor = { x: number; y: number; want: number };

/**
 * Reserve small car parks off urban streets, including the bays on both sides of each aisle: for the
 * pins, then along the streets of works, blocks and the main streets of rows. With `anchors`, car parks
 * beside the places people drive to instead, off a street nearby, never in the old town nor on
 * ground in `avoid` (§7.3 of docs/plans/image-auto-placement.md).
 */
export function parkingSites(town: Town, z: Zones, occ: Occupancy, vary: BuildContext['vary'],
    placement?: { pins: PlacedPin[]; reach: number; cam: BuildContext['cam'] }, amenity: Amount = one, anchors?: { list: Anchor[]; avoid: Footprints }): string[] {
  const spaced = catchments();
  const drives: Way[] = [];
  // Narrow paths and rails can pass between the occupancy raster's cell centres.
  const paths = new Footprints();
  for (const w of town.ways) {
    if (w.kind === 'road' || w.bridge) continue;
    const p = w.pts;
    for (let i = 2; i < p.length; i += 2) {
      const dx = p[i] - p[i - 2], dy = p[i + 1] - p[i - 1], L = Math.hypot(dx, dy);
      if (L > 0) paths.add(corners({ cx: p[i] - dx / 2, cy: p[i + 1] - dy / 2, ux: dx / L, uy: dy / L, L, w: Math.max(2, w.width) }));
    }
  }

  const drivewayWidth = 4, aisleWidth = 5;
  const access = (w: Way) => w.kind === 'road' && !w.bridge && !w.streetTram && w.cls !== 'service';
  const made: string[] = [];
  const pins = placement?.pins.filter(p => p.kind === 'parking') ?? [];
  const suitable = placement && (pins.length || anchors) ? siteGround(town, placement, 'industrial') : undefined;
  const place = (w: Way, x: number, y: number, ux: number, uy: number, pin?: PlacedPin, near = false) => {
    const entry = w.width / 2 + 3, cx = x + ux * (entry + 12), cy = y + uy * (entry + 12);
    const label = labelAt(z, cx, cy);
    const chosen = pin || near;
    const allowed = chosen ? label && (BUILT.has(label) || label === 'meadow') && !(near && label === 'old') :
      label === 'works' || label === 'blocks' || label === 'rows' && w.cls !== 'minor';
    if (!allowed) return false;
    const yard = corners({ cx, cy, ux, uy, L: 24, w: 17 });
    const driveway = corners({ cx: x + ux * entry / 2, cy: y + uy * entry / 2, ux, uy, L: entry, w: drivewayWidth });
    const ax = x + ux * entry, ay = y + uy * entry;
    const ex = ax + ux * 24, ey = ay + uy * 24;
    if (chosen) {
      if (!printableSite(placement?.cam, yard) || !suitable?.(yard) || anchors?.avoid.touches(yard) || anchors?.avoid.touches(driveway)) return false;
      // Ground tests roads to their full radius beyond each end of the centreline.
      if (anchors && (anchors.avoid.touchesDisc(x, y, drivewayWidth / 2) || anchors.avoid.touchesDisc(ax, ay, aisleWidth / 2) ||
        anchors.avoid.touchesDisc(ex, ey, aisleWidth / 2))) return false;
    } else if (![0, 2, 4, 6].every(k => labelAt(z, yard[k], yard[k + 1]) === label)) return false;
    if (!occ.allows(yard, 0) || paths.touches(yard) || paths.touches(driveway) || !spaced('parking', cx, cy, pin ? 0 : near ? 80 : apart(220, amenity(cx, cy)))) return false;
    drives.push({ kind: 'road', cls: 'service', service: 'driveway', width: drivewayWidth, pts: [x, y, ax, ay] },
      { kind: 'road', cls: 'service', service: 'parking_aisle', width: aisleWidth, pts: [ax, ay, ex, ey], ...(pin && { parkingPin: pin.id }) });
    occ.fill([yard]);
    occ.fill([driveway]);
    town.landuse.push({ cls: 'parking', shape: [{ pts: yard, seam: new Uint8Array(4) }], ...(pin && { sitePin: pin.id }) });
    return true;
  };
  if (placement) for (const pin of pins) {
    for (const site of besidePin(town.ways, pin, placement.reach, access, 15)) {
      const ux = -site.uy * site.side, uy = site.ux * site.side;
      if (place(site.way, site.mx, site.my, ux, uy, pin)) {
        made.push(pin.id);
        break;
      }
    }
  }
  if (anchors) {
    for (const p of town.landuse) if (p.cls === 'parking') spaced('parking', ...centre(p.shape[0].pts), 0);
    for (const a of anchors.list) {
      if (leftOut(vary(a.x, a.y, 14218), a.want * amenity(a.x, a.y)) || a.want * amenity(a.x, a.y) <= 0) continue;
      for (const site of besidePin(town.ways, a, 150, access, 15)) {
        if (place(site.way, site.mx, site.my, -site.uy * site.side, site.ux * site.side, undefined, true)) break;
      }
    }
    town.ways.push(...drives);
    return made;
  }
  for (const w of town.ways) {
    if (!access(w)) continue;
    walk(w.pts, 12, 45, 12, (x, y, dx, dy) => {
      if (vary(x, y, 14750) >= 0.16 * amenity(x, y)) return;
      const side = vary(x, y, 14751) < 0.5 ? -1 : 1;
      place(w, x, y, -dy * side, dx * side);
    });
  }
  town.ways.push(...drives);
  return made;
}

/** Half the length and breadth of each kind of site, m, with room beyond the markings: the largest each tries. */
export const SITE_SIZE = {
  football: [29, 19], tennis: [13, 7], basketball: [15, 8.5], track: [45, 22], playground: [7, 4], pool: [12.5, 6.25],
  cemetery: [14, 10], circus: [19, 14], windmill: [12, 8], ferrisWheel: [18, 9], bandstand: [8, 7],
  balloon: [13, 11], dinosaur: [17, 6], hedgeMaze: [15, 14], watermill: [9, 6], shipwreck: [13, 5],
} as const;

type SiteKind = Exclude<keyof typeof SITE_SIZE, AttractionKind>;
type Site = { x: number; y: number; ux: number; uy: number };
type Verge = Site & { way: Way; mx: number; my: number; side: number; distance: number };
type AmenityContext = Pick<BuildContext, 'vary' | 'ground' | 'laid' | 'z' | 'cores' | 'pins' | 'amenity' | 'homes'> & Partial<Pick<BuildContext, 'cam' | 'style' | 'target' | 'fit' | 'graph' | 'plazas'>> & {
  set: Pick<BuildContext['set'], 'likeness'> & Partial<Pick<BuildContext['set'], 'scale' | 'heightScale'>>;
};

const parkAccess = (w: Way) => (w.kind === 'path' || w.kind === 'road') && w.cls !== 'service';
const street = (w: Way) => w.kind === 'road' && w.cls !== 'service';
const WAY_SITES = {
  bus: { access: street, setback: 2, length: 5.5, width: 2, spacing: 0 },
  fuel: { access: street, setback: 9, length: 14, width: 9, spacing: 0 },
  campsite: { access: (w: Way) => w.kind === 'path' || w.kind === 'road' && w.cls === 'minor', setback: 16, length: 18, width: 12, spacing: 140 },
};

/** Sites along either verge within reach, nearest to the pin first, with room to try further along a long way. */
function besidePin(ways: Way[], pin: { x: number; y: number }, reach: number, access: (w: Way) => boolean, setback: number): Verge[] {
  const sites: Verge[] = [];
  for (const w of ways) {
    if (w.bridge || !access(w)) continue;
    const back = w.width / 2 + setback;
    // Run along the whole way. Its line can have many short segments around even a gentle bend.
    const length = pathLength(w.pts);
    if (length < 9) continue;
    const step = length / Math.ceil(length / 8);
    walk(w.pts, step / 2, step, 0, (mx, my, ux, uy) => {
      if (Math.hypot(mx - pin.x, my - pin.y) > reach + back) return;
      for (const side of [-1, 1]) {
        const x = mx - uy * back * side, y = my + ux * back * side;
        const distance = Math.hypot(x - pin.x, y - pin.y);
        if (distance < reach) sites.push({ x, y, ux, uy, distance, way: w, mx, my, side });
      }
    });
  }
  return sites.sort((a, b) => a.distance - b.distance);
}

/** Whether the base and top of the whole landmark print on the same panel. */
export function printableSite(cam: Camera | undefined, ring: number[], height = 0): boolean {
  if (!cam) return true;
  const panel = cam.panelAtGround(ring[0], ring[1]);
  if (panel < 0) return false;
  for (let k = 0; k < ring.length; k += 2)
    if (cam.panelAtGround(ring[k], ring[k + 1]) !== panel || (height > 0 && cam.sy(ring[k], ring[k + 1], height) < cam.panels[panel][1])) return false;
  return true;
}

/** Sites chosen by hand can use a clear neighbourhood lot or meadow as well as a park. */
export function siteGround(town: Town, { cam, pins }: Pick<AmenityContext, 'cam' | 'pins'>, use: 'open' | 'industrial' | 'bank' = 'open') {
  const shore = use === 'bank';
  const verges = new Footprints();
  for (const w of town.ways) {
    const p = w.pts, width = Math.max(2, w.width);
    for (let k = 2; k < p.length; k += 2) {
      const dx = p[k] - p[k - 2], dy = p[k + 1] - p[k - 1], length = Math.hypot(dx, dy);
      if (length) verges.add(corners({ cx: p[k] - dx / 2, cy: p[k + 1] - dy / 2,
        ux: dx / length, uy: dy / length, L: length + width, w: width }));
    }
  }
  const areas = [...(shore ? [] : town.water), ...town.wood, ...town.plazas, ...town.pools,
    ...town.cover.filter(a => a.cls !== 'meadow' && !(shore && a.cls === 'beach')).map(a => a.shape),
    ...town.landuse.filter(a => a.cls !== 'residential' && !(use === 'industrial' && a.cls === 'industrial')).map(a => a.shape)];
  // Land held by another ground pin keeps its use, including fallow parts of fields and meadow.
  if (cam) for (const p of pinsAt(pins, 'zone')) {
    const r = p.sr - p.sf / 2;
    if (p.kind === 'park' || (shore && (p.kind === 'water' || p.kind === 'sand')) || r <= 0) continue;
    const pts = [];
    for (let i = 0; i < 24; i++) {
      const angle = 2 * Math.PI * i / 24;
      pts.push(...cam.ground(p.sx + r * Math.cos(angle), p.sy + r * Math.sin(angle)));
    }
    areas.push([{ pts, seam: new Uint8Array(24) }]);
  }
  const index = new Index();
  areas.forEach((a, i) => index.add(i, a[0].pts));
  return (q: number[]) => {
    if (verges.touches(q)) return false;
    for (const i of index.around(q)) if (overlapsSite(areas[i], q)) return false;
    return true;
  };
}

const OPEN_SITE = new Set(['park', 'meadow', 'suburb', 'rows', 'old', 'blocks', 'towers']);
const SITE_AXES = Array.from({ length: 8 }, (_, i) => ({ ux: Math.cos(i * Math.PI / 8), uy: Math.sin(i * Math.PI / 8) }));

/**
 * Look for clear ground within walking distance. Recreation sites favour the park the pin points to.
 * A way to lie (`ux`, `uy`) is tried first, or with `keep` alone; with `score`, the best-scoring way
 * the nearest clear ground allows is taken instead of the first.
 */
function findPinnedSite(town: Town, { z, ground, laid, cam }: AmenityContext, pin: { x: number; y: number; kind: PinKindId; ux?: number; uy?: number }, reach: number,
    grounds: Footprints, suitable: (q: number[]) => boolean, [half, deep]: readonly [number, number], score?: (q: number[]) => number, keep = false): number[] | undefined {
  const height = isAttraction(pin.kind) ? ATTRACTION_HEIGHT[pin.kind] : 0;
  const parks = pin.kind === 'cemetery' ? [] : town.green;
  const host = parks.find(a => inShape(a, pin.x, pin.y));
  const vicinity = new Index();
  if (host) vicinity.add(0, host[0].pts, Math.hypot(half, deep));
  const sites: Site[] = besidePin(town.ways, pin, reach, parkAccess, Math.max(16, deep + 7));
  // Sample the whole search circle too. A small park often has no way of its own.
  const step = Math.max(4, Math.min(10, deep), reach / 16);
  sites.push(...openSites(pin, reach, step));
  const candidates = sites.flatMap(s => {
    const label = labelAt(z, s.x, s.y);
    if (!label || !OPEN_SITE.has(label) || ground.front(s.x, s.y) < deep || laid.covers(s.x, s.y)) return [];
    const park = label === 'park' ? parks.find(a => inShape(a, s.x, s.y)) : undefined;
    const distance = Math.hypot(s.x - pin.x, s.y - pin.y);
    const normal = { ...s, park, distance, rank: park ? park === host ? 0 : 2 : 3 };
    // A court can adjoin a small park even with its centre just outside the grass.
    if (host && park !== host && vicinity.at(s.x, s.y).length) return [{ ...normal, rank: 1 }, normal];
    return [normal];
  }).sort((a, b) => a.rank - b.rank || a.distance - b.distance);
  let edge: { ring: number[]; rank: number } | undefined;
  const first = pin.ux !== undefined && pin.uy !== undefined ? [{ ux: pin.ux, uy: pin.uy }] : [];
  for (const s of candidates) {
    if (edge && s.rank > edge.rank) break;
    const axes = keep && first.length ? first : [...first, ...(s.ux === 1 && s.uy === 0 ? SITE_AXES : [s, ...SITE_AXES])];
    let best: number[] | undefined, most = -Infinity;
    for (const { ux, uy } of axes) {
      // A narrow, end-on view hides the wheel, sails or twin peaks. Try the next heading or plot.
      if (height && cam && Math.abs(ux * cam.cb - uy * cam.sb) < 0.72) continue;
      const q = corners({ cx: s.x, cy: s.y, ux, uy, L: half * 2, w: deep * 2 });
      if (s.rank === 1 && !overlapsSite(host!, q)) continue;
      if (!printableSite(cam, q, height) || laid.touches(q) || grounds.touches(q) || !suitable(q) || ground.crossesStream(q)) continue;
      if (s.rank === 1 || !s.park || containsSite(s.park, q)) {
        if (!score) return q;
        const v = score(q);
        if (v > most) [best, most] = [q, v];
        continue;
      }
      // A small park can share the court's apron with the adjoining clear ground.
      edge ??= { ring: q, rank: s.rank };
    }
    if (best) return best;
  }
  return edge?.ring;
}

/**
 * Give the shared renderer the site boundary and, for a court, the particular sport it marks: for a
 * pin, or set aside by the town before the houses (`reserve`), or laid out among them.
 */
function addSite(town: Town, kind: SiteKind | AttractionKind, q: number[], x: number, y: number, pin?: string, reserve = false): void {
  const cls = kind === 'pool' ? 'swimming_pool' : kind === 'football' || kind === 'basketball' || kind === 'tennis' ? 'pitch' : kind;
  town.landuse.push({ cls, shape: [{ pts: q, seam: new Uint8Array(4) }], ...(pin ? { sitePin: pin } : reserve ? { reserved: true } : {}) });
  if (cls === 'pitch') town.pois.push({ x, y, cls, sub: kind });
}

/**
 * Reserve sites before ordinary homes take their lots: the pinned ones first, then the town's own
 * cemeteries. The ids of the pins that got a site.
 */
export function reserveSites(town: Town, ctx: AmenityContext, blocks: readonly Block[] = []): string[] {
  const requested = pinsAt(ctx.pins, 'build').filter(p => p.kind in SITE_SIZE);
  if (!requested.length && !ctx.homes) return [];
  const suitable = siteGround(town, ctx), grounds = new Footprints(), made = [];
  const reach = pinReach(ctx.set.scale ?? 0);
  let bankGround: ReturnType<typeof siteGround> | undefined;
  for (const b of town.buildings) grounds.add(b.shape[0].pts);
  for (const b of blocks) for (const l of b.lots) if (l.use) grounds.add(lotRing(l));
  for (const pin of requested) {
    const kind = pin.kind as keyof typeof SITE_SIZE;
    const cam = ctx.cam;
    let q: number[] | undefined;
    if (kind === 'watermill' || kind === 'shipwreck') {
      const clear = bankGround ??= siteGround(town, ctx, 'bank');
      q = bankSite(town, kind, pin, reach, SITE_SIZE[kind], ctx.ground, ring =>
        printableSite(cam, ring, ATTRACTION_HEIGHT[kind]) && !grounds.touches(ring) && !ctx.laid.touches(ring) && clear(ring));
    } else {
      // Leave a little depth visible behind the front of the attraction.
      const heading = isAttraction(kind) && cam ? {
        ...pin, ux: cam.cb * Math.cos(0.38) + cam.sb * Math.sin(0.38),
        uy: -cam.sb * Math.cos(0.38) + cam.cb * Math.sin(0.38),
      } : pin;
      const fit = (size: readonly [number, number]) => findPinnedSite(town, ctx, heading, reach, grounds, suitable, size);
      // A small-sided pitch fits between streets where the larger neighbourhood ground cannot.
      q = fit(SITE_SIZE[kind]) ?? (kind === 'football' ? fit([21, 14]) : undefined);
    }
    if (!q) continue;
    addSite(town, kind, q, ...centre(q), pin.id);
    grounds.add(q);
    made.push(pin.id);
  }
  townCemeteries(town, ctx, blocks, grounds, suitable);
  townRecreation(town, ctx, grounds, suitable);
  townPlaygrounds(town, ctx, blocks, grounds, suitable);
  return made;
}

/** Half the length and breadth of the burial grounds a town cemetery tries, largest first, m. */
const CEMETERY_SIZES: [number, number][] = [[45, 32], [36, 25], [27, 19], [20, 14]];
/** Homes per cemetery in a town, beyond the first; the share of villages with one of their own beside the churchyard; and the least distance between two, m. */
const CEMETERY_HOMES = 12000;
const VILLAGE_CEMETERY = 0.5;
const CEMETERY_SPACING = 1500;

/**
 * Each settlement's cemeteries, as real towns lay them out: at the edge of the town, on a road,
 * beside open land, never among works. Towns have one or more, villages often make do with the
 * churchyard. Pinned cemeteries count among them.
 */
function townCemeteries(town: Town, ctx: AmenityContext, blocks: readonly Block[], grounds: Footprints, suitable: (q: number[]) => boolean): void {
  const h = ctx.homes;
  if (!h) return;
  const amount = ctx.amenity ?? one;
  const sites: [number, number][] = town.landuse.filter(a => a.cls === 'cemetery' && (a.sitePin || a.reserved)).map(a => centre(a.shape[0].pts));
  const churches = blocks.flatMap(b => b.lots.filter(l => l.use === 'church').map(l => centre(lotRing(l))));
  const fields = new Footprints();
  for (const f of ctx.fit?.fields(SITE_SIZE.football) ?? []) fields.add(fieldGround(f, ctx.vary));
  const spaced = roomFor(sites, CEMETERY_SPACING, amount);
  const fits = (q: number[]) => spaced(...centre(q)) && suitable(q) && !fields.touches(q);
  for (const s of [...h.settlements].sort((a, b) => b.seen - a.seen || a.id - b.id)) {
    const f = amount(...s.core);
    if (s.seen <= 0 || f <= 0 || s.rank < 1) continue;
    let wanted = s.rank >= 2 ? 1 + Math.floor((s.seen * f) / CEMETERY_HOMES) : ctx.vary(...s.core, 14211) < VILLAGE_CEMETERY * f ? 1 : 0;
    wanted -= sites.filter(([x, y]) => settlementNear(h, x, y, 100) === s).length;
    if (wanted <= 0) continue;
    // The settlement's rim that shows, where its last houses meet open land.
    const rim: Cand[] = [];
    for (let k = 0; k < h.homes.length; k++) {
      if (h.settlement[k] !== s.id || !h.view[k] || h.edge[k] > 100) continue;
      const i = k % h.W, j = (k - i) / h.W;
      const x = h.x0 + (i + 0.5) * h.cell, y = h.y0 + (j + 0.5) * h.cell;
      if (labelAt(ctx.z, x, y) === 'works') continue;
      rim.push([x, y, 1 - Math.abs(h.edge[k] - 40) / 100 + (churches.some(([cx, cy]) => Math.hypot(cx - x, cy - y) < 400) ? 0.3 : 0)]);
    }
    // Smaller settlements have smaller burial grounds, off the playing fields the picture shows.
    const sizes = CEMETERY_SIZES.slice(s.rank >= 3 ? 0 : s.rank === 2 ? 1 : 2);
    let tries = 10;
    choose(fitted(ctx, 'cemetery', rim, sizes[0]), ([x, y, v]) => (spaced(x, y) ? v : -Infinity), ([x, y]) => {
      if (tries-- <= 0) return false;
      let q: number[] | undefined;
      for (const size of sizes) if ((q = findPinnedSite(town, ctx, { x, y, kind: 'cemetery' }, 80, grounds, fits, size))) break;
      if (!q) return false;
      addSite(town, 'cemetery', q, ...centre(q), undefined, true);
      grounds.add(q);
      sites.push(centre(q));
      return true;
    }, -Infinity, wanted);
  }
}

/** Homes per sports ground in a town beyond the first, the fewest homes a village has one for in European styles and elsewhere, and the least distance between two, m. Hand estimates (§3.4 of docs/plans/image-auto-placement.md). */
const SPORTS_HOMES = 3000;
const SPORTS_LEAST: [number, number] = [150, 400];
const SPORTS_SPACING = 1000;
/** Homes per tennis club, and per basketball court among blocks and towers. */
const TENNIS_HOMES = 4000;
const BASKETBALL_HOMES = 3000;
/** Homes per public pool, fewer where summers are warm, and the least distance between two, m. */
const POOL_HOMES = 15000;
const WARM_POOL_HOMES = 8000;
const POOL_SPACING = 3000;
const EUROPEAN_STYLES = new Set(['alpine', 'dutch', 'central', 'nordic', 'british', 'french', 'mediterranean', 'eastern']);
const WARM = new Set(['mediterranean', 'arid', 'tropical', 'american', 'antipodean']);

/** A candidate centre for a site, how much it is wanted there, and a way to lie the picture suggests. */
type Cand = [x: number, y: number, v: number, ux?: number, uy?: number];

/** What a cue the picture shows starts at, below a settlement's best rim, so that only the picture's weight lifts it. */
const CUE_BASE = 0.8;
/** How far from a settlement a cue may stand and still count for it, m. */
const CUE_REACH = 500;
/** The least weighted fit a playing field the picture plainly shows (`SiteFit.fields()`) must have to bring a pitch beyond the settlement's budget, as far as doubling it. */
const CUE_STRONG = 0.5;
/** Candidates that come from cues: the picture says where, so their sites are sought close by. */
const FROM_CUES = new WeakSet<Cand>();

/**
 * Candidates for a kind of site with their values raised where it fits the picture and lowered
 * where it doesn't, as far as Likeness lets the picture count (`SiteFit.fit()`).
 */
function fitted(ctx: AmenityContext, kind: SiteLook, cands: Cand[], [half, deep]: readonly [number, number]): Cand[] {
  const { fit } = ctx;
  if (!fit) return cands;
  return cands.map(([x, y, v, ux, uy]): Cand => {
    const w = fit.weight(x, y);
    return w ? [x, y, v + w * fit.fit(kind, corners({ cx: x, cy: y, ux: ux ?? 1, uy: uy ?? 0, L: half * 2, w: deep * 2 })), ux, uy] : [x, y, v, ux, uy];
  });
}

/**
 * Cues the picture shows for a kind about a settlement, valued as candidates, and those that show
 * the kind so plainly they may bring more than the budget; none where the picture doesn't count.
 */
function cuesFor(ctx: AmenityContext, kind: SiteLook, [half, deep]: readonly [number, number], s: Settlement, shows: (x: number, y: number) => boolean): { all: Cand[]; plain: Cand[] } {
  const { fit, homes: h } = ctx;
  const all: Cand[] = [], plain: Cand[] = [];
  if (!fit || !h) return { all, plain };
  const fields = kind === 'football' ? fit.fields([half, deep]) : [];
  for (const c of fit.cues(kind, [half, deep])) {
    const w = fit.weight(c.x, c.y);
    if (!w || !shows(c.x, c.y) || settlementNear(h, c.x, c.y, CUE_REACH) !== s) continue;
    const { ux, uy } = fit.axisOf(c, [half, deep]) ?? { ux: undefined, uy: undefined };
    // Only a patch that plainly shows the kind's look; a pale blob of any shape is no reason for a site.
    const m = fit.measure(kind, corners({ cx: c.x, cy: c.y, ux: ux ?? 1, uy: uy ?? 0, L: half * 2, w: deep * 2 }));
    if (m.look < PLAIN) continue;
    const v = w * fitOf(m);
    const cand: Cand = [c.x, c.y, CUE_BASE + v, ux, uy];
    FROM_CUES.add(cand);
    all.push(cand);
    if (v >= CUE_STRONG && fields.some((f) => f.x === c.x && f.y === c.y)) plain.push(cand);
  }
  return { all, plain };
}

/** The corners of the `k`th of `n` equal parts of a rectangle from `corners()`, cut across its width. */
function part(q: number[], k: number, n: number): number[] {
  const at = (a: number, b: number, t: number) => [q[a] + (q[b] - q[a]) * t, q[a + 1] + (q[b + 1] - q[a + 1]) * t];
  return [...at(0, 6, k / n), ...at(2, 4, k / n), ...at(2, 4, (k + 1) / n), ...at(0, 6, (k + 1) / n)];
}

/**
 * Each settlement's sports grounds, tennis clubs, basketball courts and public pools, set aside
 * before the houses go up (§6 of docs/plans/image-auto-placement.md): a pitch for every village of
 * a few hundred homes and more in towns, at the edge of the settlement or in a large park; clubs of
 * two to four courts; courts among blocks and towers; and a pool in larger towns. Pinned ones count.
 */
function townRecreation(town: Town, ctx: AmenityContext, grounds: Footprints, suitable: (q: number[]) => boolean): void {
  const h = ctx.homes;
  if (!h) return;
  const amount = ctx.amenity ?? one;
  const shows = (x: number, y: number) => !ctx.cam || ctx.cam.panelAtGround(x, y) >= 0;
  const style = ctx.style?.id ?? 'central';
  const sites: Partial<Record<SiteKind, [number, number][]>> = {};
  const of = (kind: SiteKind) => (sites[kind] ??= []);
  for (const a of town.landuse) {
    const [x, y] = centre(a.shape[0].pts);
    if (a.cls === 'swimming_pool') of('pool').push([x, y]);
    else if (a.cls === 'track') of('track').push([x, y]);
  }
  for (const p of town.pois) if (p.cls === 'pitch' && (p.sub === 'football' || p.sub === 'tennis' || p.sub === 'basketball')) of(p.sub).push([p.x, p.y]);
  /** How far a point lies from the nearest site of a kind, m. */
  const gap = (kind: SiteKind, x: number, y: number) => of(kind).reduce((m, [a, b]) => Math.min(m, Math.hypot(a - x, b - y)), Infinity);
  const big = town.green.filter(g => Math.abs(ringArea(g[0].pts)) >= 10000).map(g => centre(g[0].pts));
  const draw = (e: number, s: Settlement, salt: number) => Math.floor(e) + (ctx.vary(...s.core, salt) < e % 1 ? 1 : 0);
  /** Put up to `wanted` sites of a kind at the best of `cands`, each trying its sizes largest first, and say where each stood. */
  const place = (kind: SiteKind, cands: Cand[], wanted: number, sizes: (readonly [number, number])[], spacing: number, add: (q: number[]) => void = (q) => addSite(town, kind, q, ...centre(q), undefined, true), least = -Infinity) => {
    let tries = 8;
    const stood: number[][] = [];
    // Too near another site of the kind, a candidate comes last, and the farther from it the sooner.
    if (wanted > 0) choose(cands, ([x, y, v]) => {
      const d = gap(kind, x, y), far = apart(spacing, amount(x, y));
      return d < far ? -1 + d / far : v;
    }, (cand) => {
      if (tries-- <= 0) return false;
      const [x, y, , ux, uy] = cand;
      // Turned the way that fits the picture best, where it counts.
      const fit = ctx.fit, w = fit?.weight(x, y) ?? 0;
      const score = fit && w > 0 ? (q: number[]) => w * fit.fit(kind, q) : undefined;
      let q: number[] | undefined;
      const cue = FROM_CUES.has(cand);
      // A field the picture shows keeps its way at any size that fits before it is turned.
      if (cue && ux !== undefined) for (const size of sizes) if ((q = findPinnedSite(town, ctx, { x, y, kind, ux, uy }, size[1], grounds, suitable, size, score, true))) break;
      if (!q) for (const size of sizes) if ((q = findPinnedSite(town, ctx, { x, y, kind, ux, uy }, cue ? size[1] : 90, grounds, suitable, size, score))) break;
      if (!q) return false;
      add(q);
      grounds.add(q);
      of(kind).push(centre(q));
      stood.push(q);
      return true;
    }, least, wanted);
    return stood;
  };
  for (const s of [...h.settlements].sort((a, b) => b.seen - a.seen || a.id - b.id)) {
    const f = amount(...s.core);
    if (s.seen <= 0 || f <= 0 || s.rank < 1) continue;
    const mine = (x: number, y: number) => settlementNear(h, x, y, 150) === s && shows(x, y);
    const count = (kind: SiteKind) => of(kind).filter(([x, y]) => settlementNear(h, x, y, 300) === s).length;
    // Where the settlement meets open land, and its large parks.
    const rim: Cand[] = [];
    for (let k = 0; k < h.homes.length; k++) {
      if (h.settlement[k] !== s.id || !h.view[k] || h.edge[k] > 150) continue;
      const i = k % h.W, j = (k - i) / h.W;
      const x = h.x0 + (i + 0.5) * h.cell, y = h.y0 + (j + 0.5) * h.cell;
      const label = labelAt(ctx.z, x, y);
      if (label === 'works' || label === 'old') continue;
      // Best at the settlement's last row, so the ground taken is mostly the open land beyond.
      rim.push([x, y, 1 - Math.abs(h.edge[k] - 30) / 150 + (label === 'suburb' ? 0.2 : 0)]);
    }
    const parks: Cand[] = big.filter(([x, y]) => mine(x, y)).map(([x, y]) => [x, y, 1.2]);

    // Sports grounds: a pitch for each village big enough, more in towns, and a running track at a town's first.
    const least = SPORTS_LEAST[EUROPEAN_STYLES.has(style) ? 0 : 1];
    if (s.homes >= least) {
      const budget = s.rank >= 2 ? 1 + Math.floor((s.seen * f) / SPORTS_HOMES) : 1;
      const sizes = [SITE_SIZE.football, [21, 14] as const];
      const had = count('football');
      const cues = cuesFor(ctx, 'football', SITE_SIZE.football, s, shows);
      const placed = place('football', [...fitted(ctx, 'football', [...parks, ...rim], SITE_SIZE.football), ...cues.all], budget - had, sizes, SPORTS_SPACING);
      // Where the picture plainly shows playing fields, more grounds than the budget, at most twice as many.
      placed.push(...place('football', cues.plain, Math.min(cues.plain.length, 2 * budget - had - placed.length), sizes, 2 * SITE_SIZE.football[0], undefined, 0));
      if (s.rank >= 3 && placed.length && !count('track')) {
        const [x, y] = centre(placed[0]);
        place('track', [[x, y, 1]], 1, [SITE_SIZE.track], 0);
      }
    }
    // Tennis clubs of two to four courts side by side, at the edge of suburbs or in parks.
    if (s.rank >= 2) {
      const wanted = draw((s.seen * f) / TENNIS_HOMES, s, 14213) - Math.ceil(count('tennis') / 2);
      const courts = 2 + Math.floor(3 * ctx.vary(...s.core, 14214));
      const club = [SITE_SIZE.tennis[0], SITE_SIZE.tennis[1] * 2] as const;
      place('tennis', [...fitted(ctx, 'tennis', [...parks, ...rim], club), ...cuesFor(ctx, 'tennis', club, s, shows).all], wanted, [4, 3, 2].filter(n => n <= courts).map(n => [SITE_SIZE.tennis[0], SITE_SIZE.tennis[1] * n] as const), 800, (q) => {
        const n = Math.round(Math.hypot(q[6] - q[0], q[7] - q[1]) / (2 * SITE_SIZE.tennis[1]));
        for (let k = 0; k < n; k++) {
          const c = part(q, k, n);
          addSite(town, 'tennis', c, ...centre(c), undefined, true);
        }
      });
    }
    // Basketball courts on the open ground among blocks and towers.
    let tall = 0;
    const among: Cand[] = [];
    for (let k = 0; k < h.homes.length; k++) {
      if (h.settlement[k] !== s.id || !h.view[k]) continue;
      const i = k % h.W, j = (k - i) / h.W;
      const x = h.x0 + (i + 0.5) * h.cell, y = h.y0 + (j + 0.5) * h.cell;
      const label = labelAt(ctx.z, x, y);
      if (label !== 'blocks' && label !== 'towers') continue;
      tall += h.homes[k];
      if (i % 2 === 0 && j % 2 === 0) among.push([x, y, label === 'towers' ? 1.2 : 1]);
    }
    place('basketball', fitted(ctx, 'basketball', among, SITE_SIZE.basketball), draw((tall * f) / BASKETBALL_HOMES, s, 14215) - count('basketball'), [SITE_SIZE.basketball], 500);
    // A public pool in a park or beside the sports ground, in larger towns.
    const grounds_ = of('football').filter(([x, y]) => mine(x, y)).map(([x, y]): Cand => [x, y, 1.1]);
    const pools = draw((s.seen * f) / (WARM.has(style) ? WARM_POOL_HOMES : POOL_HOMES), s, 14216) - count('pool');
    // A pool's look in a picture is pale and blue, which tone alone can't tell, so it has no cues.
    const pool = fitted(ctx, 'pool', [...parks, ...grounds_, ...rim.map(([x, y, v]): Cand => [x, y, v * 0.5])], SITE_SIZE.pool);
    place('pool', pool, pools, [SITE_SIZE.pool], POOL_SPACING);
  }
}

/** How far children walk to a playground, m, how many homes one serves, and the least distance between two. */
const PLAY_REACH = 400;
const PLAY_HOMES = 800;
const PLAY_SPACING = 150;

/**
 * Playgrounds within a short walk of the homes that show (§6.4 of docs/plans/image-auto-placement.md),
 * set aside before the houses go up: in parks, in the courtyards of perimeter blocks, and on a plot
 * among the houses where neither is near, as real towns keep a corner for one.
 */
function townPlaygrounds(town: Town, ctx: AmenityContext, blocks: readonly Block[], grounds: Footprints, suitable: (q: number[]) => boolean): void {
  const { homes: h, ground, cam } = ctx;
  // Too small to show, the swings aren't laid out; judged at the reference Detail and nib, so Detail and the pen never move a site.
  if (!h || (cam && LOD.playground.m * cam.s < LOD.playground.mm)) return;
  const amount = ctx.amenity ?? one;
  const cover = new Coverage(h, true);
  const play: [number, number][] = town.landuse.filter(a => a.cls === 'playground').map(a => centre(a.shape[0].pts));
  const serve = ([x, y]: [number, number]) => {
    const f = amount(x, y);
    if (f > 0) cover.serve(x, y, apart(PLAY_REACH, f), PLAY_HOMES / f);
  };
  play.forEach(serve);
  const showsAt = (x: number, y: number) => !cam || cam.panelAtGround(x, y) >= 0;
  type Spot = { x: number; y: number; v: number; court?: number[] };
  const spots: Spot[] = [];
  for (const b of blocks) {
    if (!b.court || Math.abs(ringArea(b.court)) < 900) continue;
    const [x, y] = centre(b.court);
    if (pointInRing(x, y, b.court) && showsAt(x, y)) spots.push({ x, y, v: 0.3, court: b.court });
  }
  for (const park of town.green) {
    const ring = park[0].pts;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let k = 0; k < ring.length; k += 2) [x0, y0, x1, y1] = [Math.min(x0, ring[k]), Math.min(y0, ring[k + 1]), Math.max(x1, ring[k]), Math.max(y1, ring[k + 1])];
    // A map-fixed grid, so a park's playgrounds don't shift with its outline.
    for (let y = Math.ceil(y0 / 50) * 50; y < y1; y += 50)
      for (let x = Math.ceil(x0 / 50) * 50; x < x1; x += 50) if (inShape(park, x, y) && showsAt(x, y)) spots.push({ x, y, v: 0.5 });
  }
  const PLOT: Partial<Record<Label, number>> = { towers: 0.2, blocks: 0.2, suburb: 0.1, rows: 0, old: -0.1 };
  for (let k = 0; k < h.homes.length; k++) {
    const i = k % h.W, j = (k - i) / h.W;
    if (!h.view[k] || (i + j) % 2) continue;
    const x = h.x0 + (i + 0.5) * h.cell, y = h.y0 + (j + 0.5) * h.cell;
    const v = PLOT[labelAt(ctx.z, x, y) as Label];
    if (v !== undefined) spots.push({ x, y, v });
  }
  let tries = 40;
  choose(spots, ({ x, y, v }) => {
    const f = amount(x, y);
    if (f <= 0 || play.some(([a, b]) => Math.hypot(a - x, b - y) < apart(PLAY_SPACING, f))) return -1;
    const gain = cover.gain(x, y, apart(PLAY_REACH, f), PLAY_HOMES / f);
    return gain >= 120 / f ? (gain * f) / PLAY_HOMES + v : -1;
  }, ({ x, y, court }) => {
    if (tries-- <= 0) return false;
    let q: number[] | undefined;
    if (court) {
      const axis = bestRect(court).rect;
      const [half, deep] = SITE_SIZE.playground;
      if (axis) q = corners({ cx: x, cy: y, ux: axis.ux, uy: axis.uy, L: half * 2, w: deep * 2 });
      if (q && (![0, 2, 4, 6].every(k => pointInRing(q![k], q![k + 1], court) && toRing(q![k], q![k + 1], court) > 1) || grounds.touches(q) || !ground.clear(q))) q = undefined;
    }
    q ??= findPinnedSite(town, ctx, { x, y, kind: 'playground' }, 50, grounds, suitable, SITE_SIZE.playground);
    if (!q) return false;
    addSite(town, 'playground', q, ...centre(q), undefined, true);
    grounds.add(q);
    play.push(centre(q));
    serve(centre(q));
    return true;
  }, 0);
}

/** Streets buses run along, and the through streets beyond them a route can loop into. */
const ROUTE = new Set(['trunk', 'primary', 'secondary', 'tertiary']);
/** How far people walk to a stop, m, how many homes one serves, the least distance between two, m, and how many homes make a stop busy enough for a shelter. */
const STOP_REACH = 350;
const STOP_HOMES = 1500;
const STOP_SPACING = 250;
const STOP_BUSY = 500;
/** Homes per petrol station, the least distance between two, m, and the fewest homes a village has one for. */
const FUEL_HOMES = 3000;
const FUEL_SPACING = 800;
const FUEL_LEAST = 300;
/** Kinds of point that draw people to a stop near them. */
const STOP_ANCHORS = new Set(['school', 'hospital', 'town_hall', 'pitch', 'campsite']);

/**
 * Bus stops along the routes buses run, wherever homes are a short walk from one (§7.1 of
 * docs/plans/image-auto-placement.md): along the main streets, looping into long through streets
 * where homes are still too far from one, drawn to schools, hospitals and town halls, a stop on each
 * side of the road a little apart, with a shelter where many homes use it.
 */
function townStops(town: Town, ctx: AmenityContext, reserved: Footprints): void {
  const { homes: h, ground, laid, cam, vary } = ctx;
  if (!h) return;
  const amount = ctx.amenity ?? one;
  const cover = new Coverage(h, true);
  const stops: [number, number][] = town.pois.filter(p => p.cls === 'bus').map(p => [p.x, p.y]);
  for (const [x, y] of stops) cover.serve(x, y, STOP_REACH, STOP_HOMES);
  const anchors: [number, number][] = town.pois.filter(p => STOP_ANCHORS.has(p.cls)).map(p => [p.x, p.y]);
  for (const t of town.tagged) if (t.building === 'school') anchors.push([t.x, t.y]);
  type Spot = { x: number; y: number; ux: number; uy: number; w: Way; v: number; anchor: boolean };
  const spots: Spot[] = [];
  for (const w of town.ways) {
    if (w.kind !== 'road' || w.bridge || w.streetTram || !(ROUTE.has(w.cls) || (w.cls === 'minor' && pathLength(w.pts) >= 300))) continue;
    walk(w.pts, 20, 25, 20, (x, y, ux, uy) => {
      if (cam && cam.panelAtGround(x, y) < 0) return;
      const anchor = anchors.some(([a, b]) => Math.hypot(a - x, b - y) < 100);
      spots.push({ x, y, ux, uy, w, v: (ROUTE.has(w.cls) ? 0.2 : -0.3) + (anchor ? 0.5 : 0), anchor });
    });
  }
  choose(spots, ({ x, y, v }) => {
    const f = amount(x, y);
    if (f <= 0 || stops.some(([a, b]) => Math.hypot(a - x, b - y) < apart(STOP_SPACING, f))) return -1;
    const gain = cover.gain(x, y, apart(STOP_REACH, f), STOP_HOMES / f);
    return gain >= 100 / f ? (gain * f) / STOP_HOMES + v : -1;
  }, ({ x, y, ux, uy, w, anchor }) => {
    const f = amount(x, y);
    const busy = anchor || cover.gain(x, y, apart(STOP_REACH, f), STOP_HOMES / f) >= STOP_BUSY;
    // One stop on each side, a little apart, each where the verge is free.
    const back = w.width / 2 + 2, first = vary(x, y, 14219) < 0.5 ? -1 : 1;
    let made = 0;
    for (const side of [first, -first]) {
      const along = 9 * side;
      const sx = x + ux * along - uy * back * side, sy = y + uy * along + ux * back * side;
      if (ground.under(sx, sy) || laid.covers(sx, sy) || reserved.covers(sx, sy)) continue;
      town.pois.push({ x: sx, y: sy, cls: 'bus', sub: 'bus_stop', ...(busy && { shelter: true }) });
      made++;
    }
    if (!made) return false;
    stops.push([x, y]);
    cover.serve(x, y, apart(STOP_REACH, f), STOP_HOMES / f);
    return true;
  }, 0);
}

/**
 * Petrol stations on the main roads, about one for every 3,000 homes, most where the roads come
 * into town and in works districts, never in the old town, each with room for its forecourt.
 */
function townFuel(town: Town, ctx: AmenityContext, reserved: Footprints, rough: { shape: Town['water'][number] }[]): void {
  const { homes: h, ground, laid, cam, z } = ctx;
  if (!h) return;
  const amount = ctx.amenity ?? one;
  const stations: [number, number][] = town.pois.filter(p => p.cls === 'fuel').map(p => [p.x, p.y]);
  let expected = 0;
  for (const s of h.settlements) if (s.homes >= FUEL_LEAST) expected += (s.seen * amount(...s.core)) / FUEL_HOMES;
  const wanted = Math.floor(expected) + (ctx.vary(0, 0, 14220) < expected % 1 ? 1 : 0) - stations.length;
  if (wanted <= 0) return;
  type Spot = { x: number; y: number; w: Way; v: number };
  const spots: Spot[] = [];
  for (const w of town.ways) {
    if (w.kind !== 'road' || w.bridge || !ROUTE.has(w.cls)) continue;
    walk(w.pts, 20, 40, 20, (x, y) => {
      if (cam && cam.panelAtGround(x, y) < 0) return;
      const label = labelAt(z, x, y);
      if (label === 'old' || label === 'water') return;
      const s = settlementNear(h, x, y, 300);
      if (!s || s.homes < FUEL_LEAST) return;
      const edge = edgeAt(h, x, y);
      spots.push({ x, y, w, v: (edge < 200 ? 0.5 : 0) + (label === 'works' ? 0.3 : label === 'suburb' || label === 'meadow' ? 0.2 : 0) + (w.cls === 'tertiary' ? 0 : 0.2) });
    });
  }
  const site = WAY_SITES.fuel;
  const spaced = roomFor(stations, FUEL_SPACING, amount);
  let tries = 12;
  choose(spots, ({ x, y, v }) => (spaced(x, y) ? 1 + v : -Infinity), ({ x, y, w }) => {
    if (tries-- <= 0) return false;
    for (const s of besidePin([w], { x, y }, 30, site.access, site.setback)) {
      const label = labelAt(z, s.x, s.y);
      if (!spaced(s.x, s.y) || label === 'old' || label === 'water') continue;
      if (ground.under(s.x, s.y) || rough.some(a => inShape(a.shape, s.x, s.y))) continue;
      const q = corners({ cx: s.x, cy: s.y, ux: s.ux, uy: s.uy, L: site.length, w: site.width });
      if (!printableSite(cam, q) || !ground.clear(q) || laid.touches(q) || reserved.touches(q)) continue;
      reserved.add(q);
      laid.add(q);
      town.pois.push({ x: s.x, y: s.y, cls: 'fuel', sub: 'fuel', pinAxis: [s.ux, s.uy] });
      stations.push([s.x, s.y]);
      return true;
    }
    return false;
  }, -Infinity, wanted);
}

/** Length of shore or wood edge in open country per campsite, m, and the least distance between two. */
const CAMP_EDGE = 3000;
const CAMP_SPACING = 1500;

/**
 * Campsites on open meadow by a shore or along a wood's edge, well away from the town and reached
 * by a track or lane (§6.5 of docs/plans/image-auto-placement.md), as many as such country holds.
 */
function townCampsites(town: Town, ctx: AmenityContext, campGround: (x: number, y: number) => boolean, reserved: Footprints): void {
  const { homes: h, ground, laid, cam } = ctx;
  const amount = ctx.amenity ?? one;
  const camps: [number, number][] = town.pois.filter(p => p.cls === 'campsite').map(p => [p.x, p.y]);
  const edges: [number, number, number][] = [];
  let expected = 0;
  for (const [shapes, v] of [[town.water, 1.5], [town.wood, 1]] as const) for (const shape of shapes) {
    const ring = shape[0].pts;
    walk([...ring, ring[0], ring[1]], 25, 50, 0, (x, y, ux, uy) => {
      for (const side of [-1, 1]) {
        const px = x - uy * 50 * side, py = y + ux * 50 * side;
        if (!campGround(px, py) || (cam && cam.panelAtGround(px, py) < 0) || ground.front(px, py) > 70) continue;
        if (h && settlementNear(h, px, py, 200)) continue;
        expected += (50 * amount(px, py)) / CAMP_EDGE;
        edges.push([px, py, v]);
      }
    });
  }
  const wanted = Math.floor(expected) + (ctx.vary(0, 0, 14217) < expected % 1 ? 1 : 0);
  const site = WAY_SITES.campsite;
  let tries = 6;
  choose(edges, ([x, y, v]) => (camps.some(([a, b]) => Math.hypot(a - x, b - y) < apart(CAMP_SPACING, amount(x, y))) ? -1 : v), ([x, y]) => {
    if (tries-- <= 0) return false;
    const sites: Site[] = [...besidePin(town.ways, { x, y }, 80, site.access, site.setback), ...openSites({ x, y }, 80)];
    sites.sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
    for (const s of sites) {
      if (!campGround(s.x, s.y)) continue;
      const q = corners({ cx: s.x, cy: s.y, ux: s.ux, uy: s.uy, L: site.length, w: site.width });
      if (!printableSite(cam, q) || !ground.clear(q) || laid.touches(q) || reserved.touches(q) || ![0, 2, 4, 6].every(i => campGround(q[i], q[i + 1]))) continue;
      reserved.add(q);
      laid.add(q);
      town.pois.push({ x: s.x, y: s.y, cls: 'campsite', sub: 'camp_site' });
      camps.push([s.x, s.y]);
      return true;
    }
    return false;
  }, 0, wanted);
}

/** Put the town's own recreation beside paths and park entrances, clear of the pinned sites. */
function parkSites(town: Town, { vary, ground, laid, z, amenity = one }: AmenityContext): void {
  if (!town.green.length) return;
  const spaced = catchments(), grounds = new Footprints();
  for (const a of town.landuse) {
    if (a.cls !== 'pitch' && a.cls !== 'track' && a.cls !== 'playground') continue;
    const p = a.shape[0].pts;
    grounds.add(p);
    spaced('recreation', ...centre(p), 0);
  }
  const place = (sport: SiteKind, cx: number, cy: number, ux: number, uy: number) => {
    if (labelAt(z, cx, cy) !== 'park') return false;
    const [half, deep] = SITE_SIZE[sport];
    const q = corners({ cx, cy, ux, uy, L: half * 2, w: deep * 2 });
    if (!town.green.some(park => containsSite(park, q)) || ground.crossesStream(q) || grounds.touches(q) || laid.touches(q)) return false;
    // Overlapping discs cover the site without rejecting its own approach path.
    const strips = Math.ceil(half / deep), step = half / strips;
    const clearance = Math.hypot(step, deep);
    for (let i = 0; i < strips; i++) {
      const d = -half + (2 * i + 1) * step;
      if (ground.front(cx + ux * d, cy + uy * d) < clearance || ground.under(cx + ux * d, cy + uy * d) !== 'a park') return false;
    }
    if (!spaced('recreation', cx, cy, apart(140, amenity(cx, cy)))) return false;
    grounds.add(q);
    addSite(town, sport, q, cx, cy);
    return true;
  };
  for (const w of town.ways) {
    if (w.bridge || !parkAccess(w)) continue;
    const length = pathLength(w.pts);
    if (length < 9) continue;
    const step = length / Math.max(1, Math.round(length / 100));
    walk(w.pts, step / 2, step, 0, (x, y, ux, uy) => {
      if (vary(x, y, 14760) >= 0.55 * amenity(x, y)) return;
      const roll = vary(x, y, 14707);
      const sport = roll < 0.28 ? 'tennis' : roll < 0.56 ? 'basketball' : roll < 0.66 ? 'track' : 'playground';
      const first = vary(x, y, 14703) < 0.5 ? -1 : 1;
      for (const side of [first, -first]) {
        const back = (Math.max(16, SITE_SIZE[sport][1] + 7) + w.width / 2) * side;
        if (place(sport, x - uy * back, y + ux * back, ux, uy)) return;
      }
    });
  }
}

/** Can the viewer see a street-level feature past the buildings in front of it? */
export function streetView(town: Town, { cam, set }: Pick<AmenityContext, 'cam' | 'set'>, roofAllowance = 0) {
  if (!cam) return () => true;
  const index = new Index(), slope = cam.ca / cam.sa, heightScale = set.heightScale ?? 1;
  town.buildings.forEach((b, i) => {
    if (b.context) return;
    const p = b.shape[0].pts, back = (b.h * heightScale + roofAllowance) * slope;
    index.add(i, [...p, ...p.map((v, k) => v + back * (k % 2 ? cam.cb : cam.sb))]);
  });
  return (x: number, y: number, height: number, own = -1) => {
    for (const i of index.at(x, y)) {
      const b = town.buildings[i];
      const top = b.h * heightScale + roofAllowance;
      if (i === own || top <= height) continue;
      const back = (top - height) * slope;
      if (overlapsSite(b.shape, [x, y, x - back * cam.sb, y - back * cam.cb])) return false;
    }
    return true;
  };
}

/** Give a pin a shop on the closest housing frontage, with its shop point inside the building. */
function pinShop(town: Town, { ground, laid, cam }: AmenityContext, pin: PlacedPin, reach: number, visible: ReturnType<typeof streetView>): boolean {
  let best = -1, score = Infinity, side: [number, number] | undefined;
  for (let i = 0; i < town.buildings.length; i++) {
    const tag = town.tagged[i], b = town.buildings[i];
    if (b.context || (tag.building !== 'terrace' && tag.building !== 'apartments' && tag.building !== 'house')) continue;
    const distance = Math.hypot(tag.x - pin.x, tag.y - pin.y);
    if (distance >= reach || !inShape(b.shape, tag.x, tag.y) || !printableSite(cam, b.shape[0].pts)) continue;
    const way = ground.frontage(tag.x, tag.y, 25);
    if (way?.kind !== 'road' || way.bridge) continue;
    const ring = b.shape[0].pts;
    for (let a = 0, j = ring.length - 2; a < ring.length; j = a, a += 2) {
      const dx = ring[a] - ring[j], dy = ring[a + 1] - ring[j + 1], len = Math.hypot(dx, dy);
      if (len < 3.5) continue;
      const nx = dy / len, ny = -dx / len;
      if (cam && nx * cam.sb + ny * cam.cb >= -0.1) continue;
      const x = (ring[j] + ring[a]) / 2, y = (ring[j + 1] + ring[a + 1]) / 2;
      if (laid.covers(x + nx * 0.3, y + ny * 0.3) || !visible(x, y, 2, i)) continue;
      // A shop may turn its display round a street corner when its front door is out of sight.
      const gap = ground.front(x, y);
      if (Math.min(gap, ground.front(ring[a], ring[a + 1]), ground.front(ring[j], ring[j + 1])) > 8) continue;
      const facing = gap - ground.front(x + nx, y + ny);
      if (facing < -0.25) continue;
      const rank = distance + gap + (facing < 0.5 ? reach : 0);
      if (rank < score) { score = rank; best = i; side = [nx, ny]; }
    }
  }
  if (best < 0) return false;
  const tag = town.tagged[best];
  // Its retail use keeps the frontage when the skyline joins neighbouring housing into a tower.
  tag.building = 'retail';
  tag.shopSide = side;
  if (town.buildings[best].h < 5.5) tag.roof = 'flat';
  town.pois.push({ x: tag.x, y: tag.y, cls: 'shop', sub: 'shop' });
  return true;
}

/** Ground candidates spreading out from the pin, including places without a road or path. */
function openSites(pin: { x: number; y: number }, reach: number, step = 12): Site[] {
  const sites: Site[] = [{ x: pin.x, y: pin.y, ux: 1, uy: 0 }];
  for (let r = step; r < reach; r += step) {
    const n = Math.ceil(2 * Math.PI * r / step);
    for (let i = 0; i < n; i++) {
      const a = 2 * Math.PI * i / n;
      sites.push({ x: pin.x + r * Math.cos(a), y: pin.y + r * Math.sin(a), ux: 1, uy: 0 });
    }
  }
  return sites;
}

/** How far a core's shops reach, m: its terraces and flats within it share the core's budget of shops. */
const CORE_SHOPS = 240;
/** The share of a core's terraces and flats with a shop, and of those along the main roads beyond. */
const SHOP_SHARE = 0.1;
/** Homes a local parade of shops serves, how far its customers walk to it, m, the fewest homes worth one, and the least distance between two. Hand estimates (§7.4 of docs/plans/image-auto-placement.md). */
const PARADE_HOMES = 2000;
const PARADE_REACH = 600;
const PARADE_LEAST = 300;
const PARADE_SPACING = 400;
/** A parade's shop fronts, fewest and most, and how far from its junction they stand, m. */
const PARADE_FRONTS: readonly [number, number] = [3, 8];
const PARADE_AROUND = 70;
/** The share of junctions among terraces with a corner shop, by style, how far from its junction one stands, m, and the least distance from another shop. */
const CORNER_SHARE: Record<string, number> = { british: 0.3, dutch: 0.2, french: 0.2, mediterranean: 0.2, central: 0.15, eastern: 0.15, american: 0.15, alpine: 0.1, nordic: 0.1 };
const CORNER_AROUND = 18;
const CORNER_SPACING = 200;

/**
 * The town's shops, as real towns have them (§7.4 of docs/plans/image-auto-placement.md): a tenth
 * of the terraces and flats round each core, most on its high street, then round its squares and
 * along its main roads; a tenth of those along the main roads beyond; local parades of a few shops
 * at the junctions of main streets elsewhere,
 * enough to bring one within a walk of most homes; and corner shops at junctions among terraces,
 * more in the styles that have them. Where the town provides less, fewer plots take a shop at all.
 */
function townShops(town: Town, ctx: AmenityContext): void {
  const { ground, vary, cores, set, homes: h, graph, cam, z } = ctx;
  const amount = ctx.amenity ?? one;
  const likeness = set.likeness;
  type Plot = { x: number; y: number; way: Way; core: number; access: number; priority: number; terrace: boolean; shop?: boolean };
  const centre: Plot[] = [], elsewhere: Plot[] = [], along: Plot[] = [];
  const streets = cores.map(() => new Map<Way, number>());
  let budget = 0;
  for (const { building, x, y } of town.tagged) {
    if (building !== 'terrace' && building !== 'apartments') continue;
    const way = ground.frontage(x, y, 14);
    if (!way) continue;
    const roll = vary(x, y, 14702);
    const f = amount(x, y);
    let core = -1, distance = CORE_SHOPS;
    for (let k = 0; k < cores.length; k++) {
      const d = Math.hypot(x - cores[k][0], y - cores[k][1]);
      if (d < distance) { core = k; distance = d; }
    }
    if (core >= 0 && roll < SHOP_SHARE * f) budget++;
    // Where the town provides less, fewer plots may take a shop at all.
    if (leftOut(vary(x, y, 14212), f)) continue;
    const access = 1 - distance / CORE_SHOPS;
    if (core >= 0 && way.kind === 'road' && !way.bridge && way.cls !== 'service') {
      const rank = way.cls === 'minor' ? 1 : 1.5;
      streets[core].set(way, (streets[core].get(way) ?? 0) + access * rank);
    }
    const plot: Plot = { x, y, way, core, access, priority: roll, terrace: building === 'terrace' };
    (core >= 0 ? centre : elsewhere).push(plot);
    // Beyond the cores, the main roads have shops along them too.
    if (core < 0 && way.kind === 'road' && !way.bridge && ROUTE.has(way.cls) && roll < SHOP_SHARE * f) along.push(plot);
  }
  const shop = (p: Plot) => {
    p.shop = true;
    town.pois.push({ x: p.x, y: p.y, cls: 'shop', sub: 'shop' });
  };

  // Each core's shops: its high street first, then round its squares and along its main roads.
  const highStreets = streets.map(fronts => {
    let best: Way | undefined, score = 3;
    for (const [way, support] of fronts) if (support > score) { best = way; score = support; }
    return best;
  });
  const squares = ctx.plazas ?? [];
  const onSquare = (x: number, y: number) => squares.some(q => nearRing(q[0].pts, x, y, 25));
  for (const p of centre) {
    const pull = p.way === highStreets[p.core] ? 16 : onSquare(p.x, p.y) || (p.way.kind === 'road' && ROUTE.has(p.way.cls)) ? 6 : 0;
    p.priority /= 1 + pull * (1 - likeness) * p.access;
  }
  centre.sort((a, b) => a.priority - b.priority);
  for (const p of centre.slice(0, budget)) shop(p);
  for (const p of along) shop(p);
  if (!h || !graph) return;

  // The junctions of the street plan, with how many arms each has and how many of them are main streets.
  const junctions: { x: number; y: number; arms: number; main: number }[] = [];
  {
    const arms = new Map<number, { arms: number; main: number }>();
    for (const e of graph.edges) for (const v of [e.a, e.b]) {
      const a = arms.get(v) ?? { arms: 0, main: 0 };
      a.arms++;
      if (ROUTE.has(e.cls)) a.main++;
      arms.set(v, a);
    }
    for (const [v, a] of arms) if (a.arms >= 3) junctions.push({ x: graph.nodes[2 * v], y: graph.nodes[2 * v + 1], ...a });
  }
  const shows = (x: number, y: number) => !cam || cam.panelAtGround(x, y) >= 0;
  const inCore = (x: number, y: number) => cores.some(([cx, cy]) => Math.hypot(cx - x, cy - y) < CORE_SHOPS);

  // Local parades at the junctions of main streets beyond the cores, within a walk of most homes.
  const cover = new Coverage(h, true);
  for (const [cx, cy] of cores) cover.serve(cx, cy, PARADE_REACH, 2 * PARADE_HOMES);
  const parades: [number, number][] = [];
  const spots = junctions.filter(j => j.main >= 1 && shows(j.x, j.y) && !inCore(j.x, j.y)).map(j => ({
    ...j,
    // Its shops on the plots nearest the junction, those on the main streets first.
    plots: elsewhere.filter(p => Math.hypot(p.x - j.x, p.y - j.y) < PARADE_AROUND)
      .sort((a, b) => Math.hypot(a.x - j.x, a.y - j.y) + (ROUTE.has(a.way.cls) ? 0 : 30) - Math.hypot(b.x - j.x, b.y - j.y) - (ROUTE.has(b.way.cls) ? 0 : 30)),
  })).filter(j => j.plots.length >= PARADE_FRONTS[0]);
  choose(spots, ({ x, y }) => {
    const f = amount(x, y);
    if (f <= 0 || parades.some(([a, b]) => Math.hypot(a - x, b - y) < apart(PARADE_SPACING, f))) return -1;
    const gain = cover.gain(x, y, apart(PARADE_REACH, f), PARADE_HOMES / f);
    return gain >= PARADE_LEAST / f ? (gain * f) / PARADE_HOMES : -1;
  }, ({ x, y, plots }) => {
    const free = plots.filter(p => !p.shop);
    if (free.length < PARADE_FRONTS[0]) return false;
    const n = PARADE_FRONTS[0] + Math.floor(vary(x, y, 14222) * (PARADE_FRONTS[1] - PARADE_FRONTS[0] + 1));
    for (const p of free.slice(0, n)) shop(p);
    const f = amount(x, y);
    parades.push([x, y]);
    cover.serve(x, y, apart(PARADE_REACH, f), PARADE_HOMES / f);
    return true;
  }, 0);

  // Corner shops at junctions among terraces, clear of the other shops.
  const share = CORNER_SHARE[ctx.style?.id ?? 'central'] ?? 0.1;
  const others = town.pois.filter(p => p.cls === 'shop').map((p): [number, number] => [p.x, p.y]);
  const plots = [...centre, ...elsewhere].filter(p => p.terrace);
  for (const j of junctions) {
    const f = amount(j.x, j.y);
    const label = labelAt(z, j.x, j.y);
    if (f <= 0 || (label !== 'rows' && label !== 'old') || !shows(j.x, j.y) || vary(j.x, j.y, 14223) >= share * f) continue;
    if (others.some(([a, b]) => Math.hypot(a - j.x, b - j.y) < apart(CORNER_SPACING, f))) continue;
    let best: Plot | undefined, d = CORNER_AROUND;
    for (const p of plots) {
      const e = Math.hypot(p.x - j.x, p.y - j.y);
      if (!p.shop && e < d) { best = p; d = e; }
    }
    if (!best) continue;
    shop(best);
    others.push([best.x, best.y]);
  }
}

/** Whether a point lies within `d` of a ring's edge or inside it. */
function nearRing(ring: number[], x: number, y: number, d: number): boolean {
  if (pointInRing(x, y, ring)) return true;
  for (let a = 0, b = ring.length - 2; a < ring.length; b = a, a += 2) {
    const ax = ring[b], ay = ring[b + 1], dx = ring[a] - ax, dy = ring[a + 1] - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(ax + dx * t - x, ay + dy * t - y) < d) return true;
  }
  return false;
}

/** Give finished streets shops and stops, and lay out recreation grounds beside paths. */
export function amenitiesOf(town: Town, ctx: AmenityContext, reservedSites = reserveSites(town, ctx)): string[] {
  const { ground, laid, z, set } = ctx;
  const pins = pinsAt(ctx.pins, 'build'), made = [...reservedSites];
  const reach = pinReach(set.scale ?? 0);
  for (const a of town.landuse) if (a.sitePin || a.reserved) {
    laid.add(a.shape[0].pts);
    if (a.cls === 'swimming_pool') town.pools.push(a.shape);
  }
  parkSites(town, ctx);
  const visible = pins.some(p => p.kind === 'shop' || p.kind in WAY_SITES) ? streetView(town, ctx) : () => true;
  for (const p of pins) if (p.kind === 'shop' && pinShop(town, ctx, p, reach, visible)) made.push(p.id);
  townShops(town, ctx);
  const spaced = catchments();
  const rough = town.cover.filter(a => a.cls === 'wetland' || a.cls === 'scrub' || a.cls === 'rock');
  rough.push(...town.landuse.filter(a => a.cls === 'quarry'));
  const campGround = (x: number, y: number) => labelAt(z, x, y) === 'meadow' && !ground.under(x, y) &&
    !laid.covers(x, y) && !rough.some(a => inShape(a.shape, x, y));
  const reserved = new Footprints();
  for (const p of pins) {
    if (p.kind !== 'bus' && p.kind !== 'fuel' && p.kind !== 'campsite') continue;
    const site = WAY_SITES[p.kind];
    const sites: Site[] = besidePin(town.ways, p, reach, site.access, site.setback);
    if (p.kind === 'campsite') {
      sites.push(...openSites(p, reach));
      sites.sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y));
    }
    for (const { x, y, ux, uy } of sites) {
      if (p.kind === 'campsite' ? !campGround(x, y) : ground.under(x, y)) continue;
      if (p.kind === 'fuel') {
        const label = labelAt(z, x, y);
        if (!label || (!BUILT.has(label) && label !== 'meadow') || rough.some(a => inShape(a.shape, x, y))) continue;
      }
      // Keep the whole canopy or shelter clear, or a patch of meadow for the first camp pitches.
      const q = corners({ cx: x, cy: y, ux, uy, L: site.length, w: site.width });
      if (!printableSite(ctx.cam, q) || !ground.clear(q) || laid.touches(q) || reserved.touches(q)) continue;
      if (p.kind === 'campsite' && ![0, 2, 4, 6].every(i => campGround(q[i], q[i + 1]))) continue;
      if (!visible(x, y, p.kind === 'fuel' ? 4 : 1.5)) continue;
      if (!spaced(p.kind, x, y, site.spacing)) continue;
      reserved.add(q);
      laid.add(q);
      if (p.kind === 'campsite') town.pois.push({ x, y, cls: 'campsite', sub: 'camp_site', pinAxis: [ux, uy] });
      else if (p.kind === 'fuel') town.pois.push({ x, y, cls: 'fuel', sub: 'fuel', pinAxis: [ux, uy] });
      else town.pois.push({ x, y, cls: 'bus', sub: 'bus_stop', shelter: true });
      made.push(p.id);
      break;
    }
  }
  townStops(town, ctx, reserved);
  townFuel(town, ctx, reserved, rough);
  townCampsites(town, ctx, campGround, reserved);
  return made;
}
