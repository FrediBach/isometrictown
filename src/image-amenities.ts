/** Civic buildings, parking and neighbourhood amenities for the shared renderer in a fictional town. */
import { pointInRing, ringArea } from './geo';
import type { BuildContext, Built } from './image-buildings';
import { lotRing, type Block, type Occupancy } from './image-blocks';
import { toneAt, type Target } from './image-read';
import { centre, containsSite, Footprints, Index, inShape, overlapsSite } from './image-check';
import { labelAt, type Zones } from './image-zones';
import { BUILT } from './image-tone';
import { pinReach, pinsAt, type PinKindId, type PlacedPin } from './image-pins';
import { choose, settlementNear } from './image-siting';
import { pathLength, walk } from './streets';
import { bestRect, corners } from './shape';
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
const HOMES = new Set(['house', 'apartments', 'terrace']);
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
    if (HOMES.has(tag.building ?? '')) homes.push({ b, tag });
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

/** Reserve small car parks off urban streets, including the bays on both sides of each aisle. */
export function parkingSites(town: Town, z: Zones, occ: Occupancy, vary: BuildContext['vary'],
    placement?: { pins: PlacedPin[]; reach: number; cam: BuildContext['cam'] }, amenity: Amount = one): string[] {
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

  const access = (w: Way) => w.kind === 'road' && !w.bridge && !w.streetTram && w.cls !== 'service';
  const made: string[] = [];
  const pins = placement?.pins.filter(p => p.kind === 'parking') ?? [];
  const suitable = placement && pins.length ? siteGround(town, placement, true) : undefined;
  const place = (w: Way, x: number, y: number, ux: number, uy: number, pin?: PlacedPin) => {
    const entry = w.width / 2 + 3, cx = x + ux * (entry + 12), cy = y + uy * (entry + 12);
    const label = labelAt(z, cx, cy);
    const allowed = pin ? label && (BUILT.has(label) || label === 'meadow') :
      label === 'works' || label === 'blocks' || label === 'rows' && w.cls !== 'minor';
    if (!allowed) return false;
    const yard = corners({ cx, cy, ux, uy, L: 24, w: 17 });
    const driveway = corners({ cx: x + ux * entry / 2, cy: y + uy * entry / 2, ux, uy, L: entry, w: 4 });
    if (pin) {
      if (!onSheet(placement?.cam, yard) || !suitable?.(yard)) return false;
    } else if (![0, 2, 4, 6].every(k => labelAt(z, yard[k], yard[k + 1]) === label)) return false;
    if (!occ.allows(yard, 0) || paths.touches(yard) || paths.touches(driveway) || !spaced('parking', cx, cy, pin ? 0 : apart(220, amenity(cx, cy)))) return false;
    const ax = x + ux * entry, ay = y + uy * entry;
    drives.push({ kind: 'road', cls: 'service', service: 'driveway', width: 4, pts: [x, y, ax, ay] },
      { kind: 'road', cls: 'service', service: 'parking_aisle', width: 5, pts: [ax, ay, ax + ux * 24, ay + uy * 24], ...(pin && { parkingPin: pin.id }) });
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

// Half the site's length and breadth in metres, including room beyond the markings.
const SITE_SIZE = {
  football: [29, 19], tennis: [13, 7], basketball: [15, 8.5], track: [45, 22], playground: [7, 4], pool: [12.5, 6.25],
  cemetery: [14, 10],
} as const;

type SiteKind = keyof typeof SITE_SIZE;
type Site = { x: number; y: number; ux: number; uy: number };
type Verge = Site & { way: Way; mx: number; my: number; side: number; distance: number };
type AmenityContext = Pick<BuildContext, 'vary' | 'ground' | 'laid' | 'z' | 'cores' | 'pins' | 'amenity' | 'homes'> & Partial<Pick<BuildContext, 'cam'>> & {
  set: Pick<BuildContext['set'], 'likeness'> & Partial<Pick<BuildContext['set'], 'scale' | 'heightScale'>>;
};

const parkAccess = (w: Way) => (w.kind === 'path' || w.kind === 'road') && w.cls !== 'service';
const street = (w: Way) => w.kind === 'road' && w.cls !== 'service';
const meadowTrack = (w: Way) => w.kind === 'path' && w.cls === 'track';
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

/** Whether the entire ground footprint fits on the drawing. */
function onSheet(cam: AmenityContext['cam'], ring: number[]): boolean {
  if (!cam) return true;
  const panel = cam.panelAtGround(ring[0], ring[1]);
  if (panel < 0) return false;
  for (let k = 2; k < ring.length; k += 2) if (cam.panelAtGround(ring[k], ring[k + 1]) !== panel) return false;
  return true;
}

/** Sites chosen by hand can use a clear neighbourhood lot or meadow as well as a park. */
export function siteGround(town: Town, { cam, pins }: Pick<AmenityContext, 'cam' | 'pins'>, allowIndustrial = false) {
  const verges = new Footprints();
  for (const w of town.ways) {
    const p = w.pts, width = Math.max(2, w.width);
    for (let k = 2; k < p.length; k += 2) {
      const dx = p[k] - p[k - 2], dy = p[k + 1] - p[k - 1], length = Math.hypot(dx, dy);
      if (length) verges.add(corners({ cx: p[k] - dx / 2, cy: p[k + 1] - dy / 2,
        ux: dx / length, uy: dy / length, L: length + width, w: width }));
    }
  }
  const areas = [...town.water, ...town.wood, ...town.plazas, ...town.pools,
    ...town.cover.filter(a => a.cls !== 'meadow').map(a => a.shape),
    ...town.landuse.filter(a => a.cls !== 'residential' && !(allowIndustrial && a.cls === 'industrial')).map(a => a.shape)];
  // Land held by another ground pin keeps its use, including fallow parts of fields and meadow.
  if (cam) for (const p of pinsAt(pins, 'zone')) {
    const r = p.sr - p.sf / 2;
    if (p.kind === 'park' || r <= 0) continue;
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

/** Look for clear ground within walking distance. Recreation sites favour the park the pin points to. */
function findPinnedSite(town: Town, { z, ground, laid, cam }: AmenityContext, pin: { x: number; y: number; kind: PinKindId }, reach: number,
    grounds: Footprints, suitable: (q: number[]) => boolean, [half, deep]: readonly [number, number]): number[] | undefined {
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
  for (const s of candidates) {
    if (edge && s.rank > edge.rank) break;
    const axes = s.ux === 1 && s.uy === 0 ? SITE_AXES : [s, ...SITE_AXES];
    for (const { ux, uy } of axes) {
      const q = corners({ cx: s.x, cy: s.y, ux, uy, L: half * 2, w: deep * 2 });
      if (s.rank === 1 && !overlapsSite(host!, q)) continue;
      if (!onSheet(cam, q) || laid.touches(q) || grounds.touches(q) || !suitable(q) || ground.crossesStream(q)) continue;
      if (s.rank === 1 || !s.park || containsSite(s.park, q)) return q;
      // A small park can share the court's apron with the adjoining clear ground.
      edge ??= { ring: q, rank: s.rank };
    }
  }
  return edge?.ring;
}

/** Give the shared renderer the site boundary and, for a court, the particular sport it marks. Without a pin, the town chose the site. */
function addSite(town: Town, kind: SiteKind, q: number[], x: number, y: number, pin?: string): void {
  const cls = kind === 'pool' ? 'swimming_pool' : kind === 'football' || kind === 'basketball' || kind === 'tennis' ? 'pitch' : kind;
  town.landuse.push({ cls, shape: [{ pts: q, seam: new Uint8Array(4) }], ...(pin ? { sitePin: pin } : { reserved: true }) });
  if (cls === 'pitch') town.pois.push({ x, y, cls, sub: kind });
}

/**
 * Reserve sites before ordinary homes take their lots: the pinned ones first, then the town's own
 * cemeteries. The ids of the pins that got a site.
 */
export function reserveSites(town: Town, ctx: AmenityContext, blocks: Block[] = []): string[] {
  const requested = pinsAt(ctx.pins, 'build').filter(p => p.kind in SITE_SIZE);
  if (!requested.length && !ctx.homes) return [];
  const suitable = siteGround(town, ctx), grounds = new Footprints(), made = [];
  const reach = pinReach(ctx.set.scale ?? 0);
  for (const b of town.buildings) grounds.add(b.shape[0].pts);
  for (const b of blocks) for (const l of b.lots) if (l.use) grounds.add(lotRing(l));
  for (const pin of requested) {
    const kind = pin.kind as SiteKind;
    const fit = (size: readonly [number, number]) => findPinnedSite(town, ctx, pin, reach, grounds, suitable, size);
    // A small-sided pitch fits between streets where the larger neighbourhood ground cannot.
    const q = fit(SITE_SIZE[kind]) ?? (kind === 'football' ? fit([21, 14]) : undefined);
    if (!q) continue;
    addSite(town, kind, q, ...centre(q), pin.id);
    grounds.add(q);
    made.push(pin.id);
  }
  townCemeteries(town, ctx, blocks, grounds, suitable);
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
function townCemeteries(town: Town, ctx: AmenityContext, blocks: Block[], grounds: Footprints, suitable: (q: number[]) => boolean): void {
  const h = ctx.homes;
  if (!h) return;
  const amount = ctx.amenity ?? one;
  const sites: [number, number][] = town.landuse.filter(a => a.cls === 'cemetery' && a.sitePin).map(a => centre(a.shape[0].pts));
  const churches = blocks.flatMap(b => b.lots.filter(l => l.use === 'church').map(l => centre(lotRing(l))));
  for (const s of [...h.settlements].sort((a, b) => b.seen - a.seen || a.id - b.id)) {
    const f = amount(...s.core);
    if (s.seen <= 0 || f <= 0 || s.rank < 1) continue;
    let wanted = s.rank >= 2 ? 1 + Math.floor((s.seen * f) / CEMETERY_HOMES) : ctx.vary(...s.core, 14211) < VILLAGE_CEMETERY * f ? 1 : 0;
    wanted -= sites.filter(([x, y]) => settlementNear(h, x, y, 100) === s).length;
    if (wanted <= 0) continue;
    // The settlement's rim that shows, where its last houses meet open land.
    const rim: [number, number, number][] = [];
    for (let k = 0; k < h.homes.length; k++) {
      if (h.settlement[k] !== s.id || !h.view[k] || h.edge[k] > 100) continue;
      const i = k % h.W, j = (k - i) / h.W;
      const x = h.x0 + (i + 0.5) * h.cell, y = h.y0 + (j + 0.5) * h.cell;
      if (labelAt(ctx.z, x, y) === 'works') continue;
      rim.push([x, y, 1 - Math.abs(h.edge[k] - 40) / 100 + (churches.some(([cx, cy]) => Math.hypot(cx - x, cy - y) < 400) ? 0.3 : 0)]);
    }
    // Smaller settlements have smaller burial grounds.
    const sizes = CEMETERY_SIZES.slice(s.rank >= 3 ? 0 : s.rank === 2 ? 1 : 2);
    let tries = 10;
    choose(rim, ([x, y, v]) => (sites.some(([a, b]) => Math.hypot(a - x, b - y) < apart(CEMETERY_SPACING, f)) ? -1 : v), ([x, y]) => {
      if (tries-- <= 0) return false;
      let q: number[] | undefined;
      for (const size of sizes) if ((q = findPinnedSite(town, ctx, { x, y, kind: 'cemetery' }, 80, grounds, suitable, size))) break;
      if (!q) return false;
      addSite(town, 'cemetery', q, ...centre(q));
      grounds.add(q);
      sites.push(centre(q));
      return true;
    }, -Infinity, wanted);
  }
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
    if (distance >= reach || !inShape(b.shape, tag.x, tag.y) || !onSheet(cam, b.shape[0].pts)) continue;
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

/** Concentrate the available shops on a well-fronted street within walking distance of each centre. */
function shoppingStreets(town: Town, ground: BuildContext['ground'], vary: BuildContext['vary'], cores: BuildContext['cores'], likeness: number, amenity: Amount): void {
  const streets = cores.map(() => new Map<Way, number>());
  const plots = [];
  let budget = 0;
  for (const { building, x, y } of town.tagged) {
    if (building !== 'terrace' && building !== 'apartments') continue;
    const way = ground.frontage(x, y, 14);
    if (!way) continue;
    const roll = vary(x, y, 14702);
    const f = amenity(x, y);
    if (roll < 0.10 * f) budget++;
    // Where the town provides less, fewer plots may take a shop at all.
    if (leftOut(vary(x, y, 14212), f)) continue;
    let core = -1, distance = 240;
    for (let k = 0; k < cores.length; k++) {
      const d = Math.hypot(x - cores[k][0], y - cores[k][1]);
      if (d < distance) { core = k; distance = d; }
    }
    const access = 1 - distance / 240;
    if (core >= 0 && way.kind === 'road' && !way.bridge && way.cls !== 'service') {
      const rank = way.cls === 'minor' ? 1 : 1.5;
      streets[core].set(way, (streets[core].get(way) ?? 0) + access * rank);
    }
    plots.push({ x, y, way, core, access, priority: roll });
  }
  const highStreets = streets.map(fronts => {
    let best: Way | undefined, score = 3;
    for (const [way, support] of fronts) if (support > score) { best = way; score = support; }
    return best;
  });
  for (const p of plots) {
    if (p.way === highStreets[p.core]) p.priority /= 1 + 16 * (1 - likeness) * p.access;
  }
  plots.sort((a, b) => a.priority - b.priority);
  for (const { x, y } of plots.slice(0, budget)) town.pois.push({ x, y, cls: 'shop', sub: 'shop' });
}

/** Give finished streets shops and stops, and lay out recreation grounds beside paths. */
export function amenitiesOf(town: Town, ctx: AmenityContext, reservedSites = reserveSites(town, ctx)): string[] {
  const { vary, ground, laid, z, cores, set, amenity = one } = ctx;
  const pins = pinsAt(ctx.pins, 'build'), made = [...reservedSites];
  const reach = pinReach(set.scale ?? 0);
  for (const a of town.landuse) if (a.sitePin || a.reserved) {
    laid.add(a.shape[0].pts);
    if (a.cls === 'swimming_pool') town.pools.push(a.shape);
  }
  parkSites(town, ctx);
  const visible = pins.some(p => p.kind === 'shop' || p.kind in WAY_SITES) ? streetView(town, ctx) : () => true;
  for (const p of pins) if (p.kind === 'shop' && pinShop(town, ctx, p, reach, visible)) made.push(p.id);
  shoppingStreets(town, ground, vary, cores, set.likeness, amenity);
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
      if (!onSheet(ctx.cam, q) || !ground.clear(q) || laid.touches(q) || reserved.touches(q)) continue;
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
  for (const w of town.ways) {
    if (w.bridge || (w.kind === 'road' && (w.cls === 'minor' || w.cls === 'service'))) continue;
    const p = w.pts;
    for (let k = 2; k < p.length; k += 2) {
      const dx = p[k] - p[k - 2], dy = p[k + 1] - p[k - 1];
      const len = Math.hypot(dx, dy);
      if (len < 9) continue;
      const mx = (p[k] + p[k - 2]) / 2, my = (p[k + 1] + p[k - 1]) / 2;
      const ux = dx / len, uy = dy / len;
      const side = vary(mx, my, 14703) < 0.5 ? -1 : 1;
      const at = (along: number, back: number) => [mx + ux * along - uy * back * side, my + uy * along + ux * back * side];
      if (w.kind === 'road') {
        const [x, y] = at(0, w.width / 2 + 2);
        if (ground.under(x, y) || laid.covers(x, y) || reserved.covers(x, y)) continue;
        const f = amenity(x, y);
        if (labelAt(z, x, y) === 'works' && vary(x, y, 14704) < 0.15 * f && spaced('fuel', x, y, apart(350, f))) {
          town.pois.push({ x, y, cls: 'fuel', sub: 'fuel' });
        } else if (vary(x, y, 14705) < 0.24 * f && spaced('bus', x, y, apart(150, f))) {
          town.pois.push({ x, y, cls: 'bus', sub: 'bus_stop' });
        }
        continue;
      }
      if (w.kind !== 'path' || vary(mx, my, 14706) >= 0.20 * amenity(mx, my)) continue;
      const [x, y] = at(0, 16);
      if (meadowTrack(w) && campGround(x, y) && spaced('campsite', x, y, apart(550, amenity(x, y)))) {
        town.pois.push({ x, y, cls: 'campsite', sub: 'camp_site' });
      }
    }
  }
  return made;
}
