/**
 * Buildings for image mode (§12 of docs/plans/image-mode.md): a footprint on every lot the way
 * its zone builds, explicit heights kept smooth along a row, the evidence `classify()` reads to
 * make each one what it should be, and a few landmarks: churches by the squares and across the
 * town, a town hall on the largest square, schools with a pitch beside the parks. Streets the
 * blocks don't reach (dead ends, the town's outer edge) get buildings set along them.
 */
import { nearestOn, pointInRing, ringArea, toRing } from './geo';
import { apart, civicSites, leftOut, parishChurch, RESIDENTIAL, printableSite, siteGround, streetView } from './image-amenities';
import { CORNER, frontage, lotDepth, lotRing, merge, Occupancy, onLot, pavementOf, ROWS, strip, type Block, type Lot, type Vary } from './image-blocks';
import { centre, containsSite, Footprints, Index, ringsMeet, simpleFootprint, type Ground } from './image-check';
import { footprintAtDensity, vacant, type PlotDensity } from './image-density';
import { learntPlan, planFill, type FloorplanGuides } from './image-floorplans';
import { MONUMENT_SIZE, pinReach, pinsAt, type PinKindId, type PlacedPin } from './image-pins';
import { choose, Coverage, settlementNear, type Catchment, type Homes, type Settlement } from './image-siting';
import { BUILT, LABELS, type Label } from './image-tone';
import { labelAt, type Zones } from './image-zones';
import { hash } from './rng';
import { bestRect, corners } from './shape';
import { pathLength, walk } from './streets';
import type { Camera } from './camera';
import type { SiteFit } from './image-cues';
import type { Graph, GraphEdge } from './image-streets';
import { toneAt, type Target } from './image-read';
import type { Settings } from './settings';
import type { Style } from './styles';
import { ROAD_WIDTH, type Area, type Building, type Poi, type Shape, type Tagged, type Town, type Way } from './tiles';

/** Buildings are laid out this far beyond the ground that can show, m; those beyond it are context only. */
const MARGIN = 60;
/** Open ground between neighbouring tower walls, m. */
const TOWER_GAP = 20;
/** The most buildings a town gets (§17). */
export const MAX_BUILDINGS = 30000;
/** Storeys of each built label at its lowest and highest level. */
const STOREYS: Partial<Record<Label, [number, number]>> = { suburb: [1, 2], rows: [2, 3], old: [3, 5], blocks: [4, 7], towers: [10, 24], works: [2, 4] };
/** Rows: how far the building stands back from the front of its lot and how deep it is, m, at the zone's sparsest level and its densest. */
const ROW: Partial<Record<Label, { back: [number, number]; depth: [number, number] }>> = {
  old: { back: [0.5, 0], depth: [11, 14] },
  rows: { back: [2.5, 1], depth: [9, 12] },
  blocks: { back: [2, 0], depth: [13, 16] },
};
/** The narrowest plot in a row on paper, mm: at coarse scales rows are drawn as fewer, longer buildings. */
export const ROW_LOT_MM = 1.4;
/** How often a street side of each row zone repeats one learnt plan, as builders put up a terrace, rather than each house going its own way. */
const UNIFORM: Partial<Record<Label, number>> = { rows: 0.8, blocks: 0.5, old: 0.3 };
/** Churches stand at least this far apart, m. */
const CHURCH_SPACING = 350;
/** How far a place of worship's congregation walks in older fabric and in suburbs, m, and how many homes one serves. Hand estimates (§3.4 of docs/plans/image-auto-placement.md). */
const WORSHIP_REACH: [number, number] = [600, 1000];
const WORSHIP_HOMES = 2000;
/** How far children walk to a primary school, m, how many homes one serves, and the fewest homes a settlement has one for. */
const SCHOOL_REACH = 700;
const SCHOOL_HOMES = 1500;
const SCHOOL_LEAST = 400;
/** Homes per hospital, and the least distance between two, m. */
const HOSPITAL_HOMES = 25000;
const HOSPITAL_SPACING = 3000;
/** How far a fire station's engines reach as the crow flies, m (about 2 km by road), how many homes one serves, the fewest a village has one for, and the least distance between two. */
const FIRE_REACH = 1500;
const FIRE_HOMES = 12000;
const FIRE_LEAST = 150;
const FIRE_SPACING = 1200;
/** Streets a fire station can stand on, and the main ones among them. */
const FIRE_STREETS = new Set(['trunk', 'primary', 'secondary', 'tertiary', 'minor']);
const MAIN = new Set(['trunk', 'primary', 'secondary', 'tertiary']);
/** The share of villages with a town hall of their own; small towns and up always have one. */
const VILLAGE_HALL = 0.6;
/** A town hall stands at most this far from its settlement's core, m. */
const HALL_REACH = 400;
/** What the frontage rows mark in the occupancy raster: they share walls only with each other. */
const SHARED = 2;
/** And what lots mark: they share their cut lines only with each other. */
const LOT = 3;
/** Schools stand at least half this far apart, m. */
const SCHOOL_SPACING = 700;

/** What the buildings come to: footprints with their evidence, points of interest, and land use for schools and pitches. */
export type Built = { buildings: Building[]; tagged: Tagged[]; pois: Poi[]; landuse: Area[]; pools: Shape[]; /** Ids of pins put up while building. */ pinsMade?: string[] };
export type BuildContext = { cam: Camera; target: Target; z: Zones; set: Settings; style: Style; box: number[]; vary: Vary; /** The same variation under another seed, for what a seed pin stands on. */ reseed?: (seed: number) => Vary; occ: Occupancy; ground: Ground; laid: Footprints; plazas: Shape[]; parks: Shape[]; paths: Way[]; ways: Way[]; cores: [number, number][]; mmPerMetre: number; density?: PlotDensity; guides?: FloorplanGuides;
  /** Things pinned by hand on the picture. */
  pins?: PlacedPin[];
  /** Who lives where, and the settlements they make (§3.2 of docs/plans/image-auto-placement.md). */
  homes?: Homes;
  /** Assignments made by the school siting pass, including reserved lots that fail to build. */
  schoolCatchments?: Catchment[];
  /** How much the town provides of its own accord where a point stands: 1 as real towns, 0 none (`amenityFactor()`). */
  amenity?: (x: number, y: number) => number;
  /** Ids of the pins put up while laying out the town, before any building. */
  placed?: ReadonlySet<string>;
  /** How well the town's own sites fit the picture where they would stand (§3.7 of docs/plans/image-auto-placement.md). */
  fit?: SiteFit;
  /** The street plan, for the junctions shops and lights stand at. */
  graph?: Graph };

const rect = (F: [number, number], u: [number, number], v: [number, number], w: number, d: number): number[] => [
  F[0], F[1], F[0] + u[0] * w, F[1] + u[1] * w, F[0] + u[0] * w + v[0] * d, F[1] + u[1] * w + v[1] * d, F[0] + v[0] * d, F[1] + v[1] * d,
];
/** A pool fitted across the back garden, three metres beyond the furthest wall. */
function poolBehind(house: number[], r: (salt: number) => number): number[] {
  const dx = house[2] - house[0], dy = house[3] - house[1], width = Math.hypot(dx, dy);
  const u: [number, number] = [dx / width, dy / width], v: [number, number] = [-u[1], u[0]];
  let depth = 0;
  for (let i = 4; i < house.length; i += 2)
    depth = Math.max(depth, (house[i] - house[0]) * v[0] + (house[i + 1] - house[1]) * v[1]);
  const length = Math.min(width, 5.5 + 4 * r(14731)), breadth = 2.8 + 2 * r(14732);
  const along = (width - length) * (0.25 + 0.5 * r(14733));
  const start: [number, number] = [house[0] + along * u[0] + (depth + 3) * v[0], house[1] + along * u[1] + (depth + 3) * v[1]];
  const form = r(14734);
  if (form < 0.35) return rect(start, u, v, length, breadth);
  // The same curve ranges from an oval plunge pool to a lap pool with softly rounded corners.
  const exponent = 0.32 + 0.68 * r(14735);
  const round = (n: number) => Math.sign(n) * Math.abs(n) ** exponent;
  const pts: number[] = [];
  for (let i = 0; i < 20; i++) {
    const a = i * Math.PI / 10;
    const dx = length * (1 + round(Math.cos(a))) / 2, dy = breadth * (1 + round(Math.sin(a))) / 2;
    pts.push(start[0] + dx * u[0] + dy * v[0], start[1] + dx * u[1] + dy * v[1]);
  }
  return pts;
}

function poolClearance(pts: number[], x: number, y: number): number {
  let radius = 0;
  for (let i = 0; i < pts.length; i += 2) radius = Math.max(radius, Math.hypot(pts[i] - x, pts[i + 1] - y));
  return radius + 1;
}
/** A unit-box plan laid on a rectangle: `F` its front corner, `u` along the street, `v` in from it, `W` × `D` m. */
function placed(plan: readonly number[], F: readonly number[], u: readonly number[], v: readonly number[], W: number, D: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < plan.length; i += 2) out.push(F[0] + u[0] * plan[i] * W + v[0] * plan[i + 1] * D, F[1] + u[1] * plan[i] * W + v[1] * plan[i + 1] * D);
  return out;
}

/**
 * Lay a street-facing rectangle out as a plan its zone builds: one learnt from real towns, or now
 * and then a bevelled tower or a works pair of halls round a service court. Sawtooth halls stay plain.
 */
function shapedPlan(q: number[], label: Label, roof: string | undefined, r: (salt: number) => number, mmPerMetre: number): number[] {
  if (roof === 'sawtooth') return q;
  const pick = r(14680);
  const ux = q[2] - q[0], uy = q[3] - q[1];
  const vx = q[6] - q[0], vy = q[7] - q[1];
  const width = Math.hypot(ux, uy), depth = Math.hypot(vx, vy);
  const cut = 0.26 + 0.10 * r(14681);
  let outline: number[];
  if (label === 'towers' && pick < 0.2) {
    // Equal setbacks in metres keep the corner facets square on long slabs too.
    const setback = Math.min(width, depth) * (0.16 + 0.08 * r(14682));
    const a = setback / width, b = setback / depth;
    outline = [a, 0, 1 - a, 0, 1, b, 1, 1 - b, 1 - a, 1, a, 1, 0, 1 - b, 0, b];
  } else if (label === 'works' && width >= 24 && depth >= 8 && pick < 0.12) {
    // Two parallel halls can share a central link, leaving loading courts at both ends.
    const front = depth >= 22 && pick < 0.06 ? [0.32, 0, 0.32, cut, 0.68, cut, 0.68, 0] : [];
    outline = [0, 0, ...front, 1, 0, 1, 1, 0.68, 1, 0.68, 1 - cut, 0.32, 1 - cut, 0.32, 1, 0, 1];
  } else {
    const plan = learntPlan(label, width, depth, mmPerMetre, false, r(14940), r(14941));
    if (!plan) return q;
    outline = plan.ring;
  }
  return placed(outline, q, [ux / width, uy / width], [vx / depth, vy / depth], width, depth);
}


const within = (ring: number[], lot: number[]) => {
  for (let k = 0; k < ring.length; k += 2) if (!pointInRing(ring[k], ring[k + 1], lot) && toRing(ring[k], ring[k + 1], lot) > 0.05) return false;
  const [cx, cy] = centre(ring);
  return pointInRing(cx, cy, lot);
};

/** Keep workshops inside industry. A cell's corners reach half a diagonal beyond its centre. */
function industrialGround(ring: number[], z: Zones): boolean {
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (let k = 0; k < ring.length; k += 2) {
    const i = Math.floor((ring[k] - z.x0) / z.cell), j = Math.floor((ring[k + 1] - z.y0) / z.cell);
    left = Math.min(left, i); right = Math.max(right, i);
    bottom = Math.min(bottom, j); top = Math.max(top, j);
  }
  if (left < 0 || bottom < 0 || right >= z.W || top >= z.H) return false;
  for (let j = bottom; j <= top; j++) {
    for (let i = left; i <= right; i++) {
      if (LABELS[z.label[j * z.W + i]] === 'works') continue;
      const x = z.x0 + (i + 0.5) * z.cell, y = z.y0 + (j + 0.5) * z.cell;
      if (pointInRing(x, y, ring) || toRing(x, y, ring) <= z.cell * Math.SQRT1_2) return false;
    }
  }
  return true;
}

/**
 * A lot's front, along the street: where it starts, the unit along it, the unit inwards, and its
 * length. A lot spanning a corner fronts along its longer leg.
 */
function frontOf(l: Lot): { A: [number, number]; u: [number, number]; v: [number, number]; L: number } {
  const o = l.o;
  const n = o.length / 2;
  let split = -1;
  let sharpest = (CORNER * Math.PI) / 180;
  for (let k = 1; k < n - 1; k++) {
    const a = Math.atan2(o[k * 2 + 1] - o[k * 2 - 1], o[k * 2] - o[k * 2 - 2]);
    const b = Math.atan2(o[k * 2 + 3] - o[k * 2 + 1], o[k * 2 + 2] - o[k * 2]);
    let t = Math.abs(b - a);
    if (t > Math.PI) t = 2 * Math.PI - t;
    if (t > sharpest) [sharpest, split] = [t, k];
  }
  let [s, e] = [0, n - 1];
  if (split > 0) {
    const first = Math.hypot(o[split * 2] - o[0], o[split * 2 + 1] - o[1]);
    const second = Math.hypot(o[(n - 1) * 2] - o[split * 2], o[(n - 1) * 2 + 1] - o[split * 2 + 1]);
    [s, e] = first >= second ? [0, split] : [split, n - 1];
  }
  const ax = o[s * 2];
  const ay = o[s * 2 + 1];
  const L = Math.hypot(o[e * 2] - ax, o[e * 2 + 1] - ay) || 1;
  const u: [number, number] = [(o[e * 2] - ax) / L, (o[e * 2 + 1] - ay) / L];
  return { A: [ax, ay], u, v: [-u[1], u[0]], L };
}

/** Follow the outward normal of the fitted hall's first (street-facing) wall to the yard boundary.
 * A frontage hit gives a gate. A side or rear boundary cannot give access to the street. */
function schoolGate(hall: number[], yard: number[], frontage: number[]) {
  const entrance: [number, number] = [(hall[0] + hall[2]) / 2, (hall[1] + hall[3]) / 2];
  // A concave frontage can pass behind the middle of an otherwise fitted wall.
  if (!pointInRing(...entrance, yard) && toRing(...entrance, yard) > 1e-8) return { entrance, gate: null };
  const nx = hall[3] - hall[1], ny = hall[0] - hall[2];
  let nearest = Infinity, gate: [number, number] | null = null;
  for (let i = 0; i < yard.length; i += 2) {
    const j = (i + 2) % yard.length;
    const dx = yard[j] - yard[i], dy = yard[j + 1] - yard[i + 1];
    const det = nx * dy - ny * dx;
    if (Math.abs(det) < 1e-10) continue;
    const x = yard[i] - entrance[0], y = yard[i + 1] - entrance[1];
    const along = (x * ny - y * nx) / det, out = (x * dy - y * dx) / det;
    if (along < 0 || along > 1 || out < -1e-10 || out >= nearest) continue;
    nearest = out;
    gate = i + 2 < frontage.length ? [yard[i] + along * dx, yard[i + 1] + along * dy] : null;
  }
  return { entrance, gate };
}

/** Whether a lot's back is about as long as its front, so a plan laid on it isn't squeezed into a wedge. */
function squareish(l: Lot): boolean {
  let o = 0;
  let i = 0;
  for (let k = 2; k < l.o.length; k += 2) {
    o += Math.hypot(l.o[k] - l.o[k - 2], l.o[k + 1] - l.o[k - 1]);
    i += Math.hypot(l.i[k] - l.i[k - 2], l.i[k + 1] - l.i[k - 1]);
  }
  return i > 0.75 * o && i < 1.33 * o;
}

/** How much a pitched roof adds over the walls, as `classify()` reckons it, for a building this wide. */
const allowance = (w: number, style: Style) => Math.min((w / 2) * Math.tan(((style.pitch[0] + style.pitch[1]) * Math.PI) / 360), 13) * 0.45;

type Plan = { school?: Building['school']; ring: number[]; pool?: number[]; h: number; building: string; roof?: string; across?: boolean; poi?: Poi; tower?: boolean; deepen?: (more: number) => number[] };

/** A building plot on a street the blocks don't reach. Its index follows the street walk, even where a plot is skipped. */
export type FrontageLot = { ring: number[]; label: Label; level: number; warmth: number; way: number; side: number; index: number };

type FrontageOptions = { record?: FrontageLot[]; tuned?: ReadonlyMap<number, FrontageLot> };

type DensityPlot = { empty: boolean; row: boolean; fits: (ring: number[]) => boolean; record?: FrontageLot; deepen?: (more: number) => number[] };

/** The seed pins a build reads. */
const seedPins = (c: BuildContext) => pinsAt(c.pins, 'build').filter((p) => p.kind === 'seed');

/** The last seed pin standing on a plot, if any. */
function seedOn(seeds: readonly PlacedPin[], inside: (x: number, y: number) => boolean): PlacedPin | undefined {
  let pin: PlacedPin | undefined;
  for (const p of seeds) if (inside(p.x, p.y)) pin = p;
  return pin;
}

/** The variation for a plot: under a seed pin, the pin's own; otherwise the drawing's. */
function varyOn(c: BuildContext, pin: PlacedPin | undefined): Vary {
  if (!pin) return c.vary;
  const own = pin.seed ?? 1;
  return c.reseed?.(own) ?? ((x, y, salt) => hash(Math.round(x), Math.round(y), own, salt));
}

/** Note a seed pin as made once a building stands on the plot it rolled. */
function seeded(out: Built, pin: PlacedPin | undefined): void {
  if (pin && !out.pinsMade?.includes(pin.id)) (out.pinsMade ??= []).push(pin.id);
}

/** Lay out the buildings on the blocks' lots, then along the streets the blocks don't reach. */
export function buildingsOf(blocks: Block[], c: BuildContext, frontageOptions?: FrontageOptions): Built {
  const { set, style, vary, occ, laid } = c;
  const [bx0, by0, bx1, by1] = c.box;
  const inBox = (x: number, y: number, pad: number) => x >= bx0 - pad && x <= bx1 + pad && y >= by0 - pad && y <= by1 + pad;
  const out: Built = { buildings: [], tagged: [], pois: [], landuse: [], pools: [] };
  const plots: (DensityPlot | undefined)[] | undefined = c.density ? [] : undefined;
  const likeness = Math.max(0, Math.min(1, set.likeness));
  const worship = style.id === 'arid' ? 'mosque' : style.id === 'eastAsian' ? 'temple' : 'church';

  // A mixed block is cut to its majority's plot width. Leave conflicting frontage to the
  // street planner so it can fit buildings to the land use painted here. Civic sites keep their lots.
  const matchesMask = (lot: Lot, x: number, y: number) => {
    if (!c.z.held || lot.use) return true;
    const requested = labelAt(c.z, x, y, true);
    return !requested || requested === lot.label || !BUILT.has(requested);
  };

  // Lots in order: landmarks first, then block by block; each takes its ground or is dropped.
  const all: Lot[] = blocks.flatMap((b) => b.lots).filter((l) => {
    const [x, y] = centre(lotRing(l));
    return inBox(x, y, MARGIN) && matchesMask(l, x, y);
  });
  all.sort((a, b) => (b.use ? 1 : 0) - (a.use ? 1 : 0));
  const kept = all.filter((l) => {
    const ring = lotRing(l);
    if (!occ.free(ring, LOT)) return false;
    occ.take(ring, LOT);
    return true;
  });
  kept.sort((a, b) => a.block - b.block || a.side - b.side || a.index - b.index);

  const gardenPools = new Map<Building, number[]>();
  const towers = new Map<number, number[]>();
  const towerIndex = new Index();
  const reserveTower = (i: number, ring: number[]) => {
    towers.set(i, ring);
    towerIndex.add(i, ring, TOWER_GAP);
  };
  const clearOfTowers = (ring: number[], own = -1) => {
    for (const i of towerIndex.around(ring)) {
      if (i === own) continue;
      const other = towers.get(i)!;
      if (ringsMeet(ring, other)) return false;
      // For disjoint outlines the closest points include a corner of one of the two.
      for (const [a, b] of [[ring, other], [other, ring]]) {
        for (let k = 0; k < a.length; k += 2) if (toRing(a[k], a[k + 1], b) < TOWER_GAP) return false;
      }
    }
    return true;
  };
  const add = (p: Plan, lot?: Lot): boolean => {
    if (out.buildings.length >= MAX_BUILDINGS || !simpleFootprint(p.ring) || !c.ground.clear(p.ring) || laid.clash(p.ring)) return false;
    const [cx, cy] = centre(p.ring);
    if (lot && !matchesMask(lot, cx, cy)) return false;
    if (p.tower) {
      if (!clearOfTowers(p.ring)) return false;
      reserveTower(out.buildings.length, p.ring);
    }
    laid.add(p.ring);
    const b: Building = { shape: [{ pts: p.ring, seam: new Uint8Array(p.ring.length / 2) }], h: p.h, min: 0 };
    if (!inBox(cx, cy, 0)) b.context = true;
    out.buildings.push(b);
    if (p.school?.host === 'lot') {
      b.school = p.school;
      const { yard, pitch } = p.school;
      out.landuse.push({ cls: 'school', shape: [{ pts: yard, seam: new Uint8Array(yard.length / 2) }] });
      if (pitch) out.landuse.push({ cls: 'pitch', shape: [{ pts: pitch, seam: new Uint8Array(4) }] });
    }
    if (p.pool) gardenPools.set(b, p.pool);
    const tag: Tagged = { x: cx, y: cy, building: p.building, roof: p.roof, across: p.across, from: 'image' };
    if (lot && RESIDENTIAL.has(p.building)) {
      const at = nearestOn(lot.o, cx, cy);
      if (at) {
        tag.homeFront = [at[0], at[1]];
        tag.homeFrontNormal = [at[3], -at[2]];
      }
    }
    out.tagged.push(tag);
    if (p.poi) out.pois.push({ ...p.poi, x: cx, y: cy });
    return true;
  };

  // A seed pin on a lot lays it out with its own seed: the same choices, rolled anew.
  const seeds = seedPins(c);

  // Storeys along each street side, kept smooth: neighbours differ by one at full realism, three at full likeness.
  const step = Math.round(1 + 2 * likeness);
  let prev: Lot | null = null;
  let prevSt = 0;
  for (const l of kept) {
    const [lo, hi] = STOREYS[l.label] ?? [1, 2];
    const [fx, fy] = [l.o[0], l.o[1]];
    const pin = seeds.length ? seedOn(seeds, (x, y) => pointInRing(x, y, lotRing(l))) : undefined;
    const lv = varyOn(c, pin);
    let st = Math.max(lo, Math.min(hi, Math.round(lo + (hi - lo) * l.level + (lv(fx, fy, 14042) - 0.5) * 0.9)));
    const next = prev && prev.block === l.block && prev.side === l.side && l.index === prev.index + 1;
    if (next && !l.use && !prev!.use) st = Math.max(prevSt - step, Math.min(prevSt + step, st));
    prev = l;
    prevSt = st;
    const plans = footprints(l, st, lv);
    if (c.density && plots && plans.length && !l.use) {
      const lot = lotRing(l);
      const [x, y] = centre(lot);
      const densityPlot = { empty: vacant(c.density.change(x, y), x, y, vary), row: ROWS.has(l.label),
        fits: (ring: number[]) => within(ring, lot) && (!c.z.held || matchesMask(l, ...centre(ring))) };
      for (const p of plans) if (add(p, l)) {
        plots[out.buildings.length - 1] = p.deepen ? { ...densityPlot, deepen: p.deepen } : densityPlot;
        seeded(out, pin);
      }
    } else for (const p of plans) if (add(p, l)) seeded(out, pin);
  }

  /** The footprints on one lot. */
  function footprints(l: Lot, st: number, lv: Vary): Plan[] {
    const ring = lotRing(l);
    const D = lotDepth(l);
    const { A, u, v, L } = frontOf(l);
    const [mx, my] = centre(ring);
    const r = (salt: number) => lv(mx, my, salt);
    // Rows keep one roof habit, building line and depth along a street side.
    const side = (salt: number) => hash(l.block, l.side, set.seed, salt);
    const at = (range: [number, number]) => range[0] + (range[1] - range[0]) * l.level;
    const pitched = (salt: number) => (ROWS.has(l.label) ? side(salt) : r(salt)) < l.warmth;

    /** The first of some rectangles, centred on the front (along it, into the lot, set back, m), that fits on the lot. */
    const fit = (sizes: [number, number, number][]) => {
      for (const [along, into, back] of sizes) {
        if (along < 6 || into < 6) continue;
        const q = rect([A[0] + u[0] * (L - along) * 0.5 + v[0] * back, A[1] + u[1] * (L - along) * 0.5 + v[1] * back], u, v, along, into);
        if (within(q, ring)) return q;
      }
      return null;
    };
    if (l.use === 'church' || l.use === 'school' || l.use === 'hospital') {
      const q = landmarkRing(l, l.use, r);
      if (q && l.use === 'church') {
        // A churchyard round it, where the lot has room for one.
        if (q.yard) out.landuse.push({ shape: [{ pts: ring, seam: new Uint8Array(ring.length / 2) }], cls: 'cemetery' });
        return [{ ring: q.ring, h: 13 + 4 * r(14044), building: worship }];
      }
      if (q && l.use === 'school') {
        const pitch = pitchBy(q.ring, u, c);
        return [{ ring: q.ring, school: { host: 'lot', pinId: l.schoolPin ?? null, yard: ring, frontage: l.o, ...schoolGate(q.ring, ring, l.o), pitch }, h: (2 + Math.round(r(14045))) * style.floor, building: 'school', roof: 'flat' }];
      }
      if (q) return [{ ring: q.ring, h: (4 + Math.round(2 * r(14091))) * style.floor, building: 'hospital', roof: 'flat', poi: { x: 0, y: 0, cls: 'hospital', sub: 'hospital' } }];
    }
    const hall = l.use === 'townhall' ? { building: 'civic', poi: { x: 0, y: 0, cls: 'town_hall', sub: 'townhall' } } : null;

    if (ROWS.has(l.label)) {
      const R = ROW[l.label]!;
      const back = at(R.back);
      const dep = R.depth[0] + (R.depth[1] - R.depth[0]) * side(14046);
      // Fractions of the block's depth, the same on every lot, so neighbours share their corners.
      const f0 = Math.min(0.3, back / l.depth);
      const f1 = Math.min(1, (back + dep) / l.depth);
      let q = strip(l, f0, f1);
      let deepest = Math.min(dep, l.depth - back);
      let deepen: ((more: number) => number[]) | undefined;
      const guided = c.guides && !hall ? c.guides.row(q, (p) => within(p, ring) && c.ground.clear(p) && !laid.clash(p)) : q;
      if (guided !== q) q = guided;
      else if (!hall) {
        // A plan learnt from real terraces: wings reaching back into the yard, a stair tower, a
        // narrower rear range. A street side often repeats one, mirrored house by house in pairs.
        const run = side(14942) < (UNIFORM[l.label] ?? 0);
        const pick = run ? side(14943) : r(14943);
        const flip = run ? ((l.index + (side(14944) < 0.5 ? 0 : 1)) % 2 ? 0.25 : 0.75) : r(14944);
        const main = (f1 - f0) * l.depth;
        const plan = squareish(l) ? learntPlan(l.label, frontage(l), main, c.mmPerMetre, true, pick, flip) : null;
        // Wings reach as far back as the lot lets them, so long as the main range keeps most of its depth.
        const reach = plan && Math.min(plan.depth, l.depth - back - 1);
        if (plan && reach && reach >= main) {
          const p = onLot(l, plan.ring, back, reach);
          if (within(p, ring)) {
            q = p;
            deepest = reach;
            deepen = (more) => onLot(l, plan.ring, back, reach * (1 + more));
          }
        }
      }
      const s = hall ? st + 1 : st;
      const roof = pitched(14047) ? undefined : 'flat';
      const h = s * style.floor + (roof ? 0 : allowance(Math.min(dep, D), style));
      const building = hall?.building ?? (l.label === 'old' && s > 3 ? 'apartments' : l.label === 'blocks' ? 'apartments' : 'terrace');
      const plans: Plan[] = [{ ring: q, h, building, roof, poi: hall?.poi, deepen }];
      // A back building behind a yard, on a plot deep enough, the more often the denser the zone.
      const yard = 3 + 3 * side(14096);
      const rear0 = back + Math.max(dep, deepest) + yard;
      const rearDepth = Math.min(l.depth - rear0 - 1, 8 + 6 * side(14097));
      if (!hall && rearDepth >= 5 && r(14098) < l.level) {
        const rs = Math.max(1, s - 2);
        plans.push({ ring: strip(l, rear0 / l.depth, (rear0 + rearDepth) / l.depth), h: rs * style.floor + (roof ? 0 : allowance(rearDepth, style)), building: 'terrace', roof });
      }
      // On less built-up plots a small workshop stands at the far end of the yard.
      if (!hall && plans.length === 1 && D > rear0 + 7 && L >= 6 && r(14710) < 0.22) {
        const w = Math.min(6, L - 2), d = 4;
        const back = Math.min(D - d - 1, rear0 + 4);
        const q = rect([A[0] + u[0] + v[0] * back, A[1] + u[1] + v[1] * back], u, v, w, d);
        if (within(q, ring)) plans.push({ ring: q, h: 3, building: 'shed', roof: style.id === 'arid' ? 'flat' : 'skillion' });
      }
      return plans;
    }
    if (l.label === 'suburb') {
      if (hall) {
        const q = fit([
          [24, 14, 6],
          [20, 12, 4],
          [16, 12, 3],
          [Math.min(L - 5, 14), 11, 3],
        ]);
        if (q) return [{ ring: q, h: 3 * style.floor, building: 'civic', poi: hall.poi }];
      }
      const plans: Plan[] = [];
      let ww = Math.min(9 + 3 * r(14048), L - 5);
      let dd = 8 + 3 * r(14049);
      let sb = 7 - 3 * l.level + 3 * (r(14050) - 0.5);
      if (ww < 6) return [];
      const m = L / 2 + (r(14051) - 0.5) * Math.max(0, L - ww - 5) * 0.6;
      const right = r(14053) < 0.5;
      // A plan learnt from real suburbs. One that leaves part of its box empty (an L, a porch
      // recess) first tries a box a little larger, so the house keeps about its floor area.
      const plan = learntPlan('suburb', ww, dd, c.mmPerMetre, false, r(14940), r(14941));
      const grow = plan ? Math.min(1.2, 1 / Math.sqrt(planFill(plan.ring))) : 1;
      let house: number[] | null = null;
      let houseDepth = dd;
      for (let tries = 0; tries < 3 && !house; tries++) {
        const [w, d] = tries === 0 ? [ww * grow, dd * grow] : [ww, dd];
        const F: [number, number] = [A[0] + u[0] * (m - w / 2) + v[0] * sb, A[1] + u[1] * (m - w / 2) + v[1] * sb];
        const q = plan ? placed(plan.ring, F, u, v, w, d) : rect(F, u, v, w, d);
        if (within(q, ring)) [house, houseDepth] = [q, d];
        else if (tries > 0) {
          sb *= 0.6;
          dd *= 0.85;
          ww *= 0.9;
        }
      }
      if (!house) return [];
      const roof = pitched(14056) ? undefined : 'flat';
      const s = Math.min(st, 2);
      if (c.guides) house = c.guides.detached(house, (p) => within(p, ring) && c.ground.clear(p) && !laid.clash(p));
      plans.push({ ring: house, h: s * style.floor + (roof ? 0 : allowance(Math.min(ww, dd), style)), building: 'house', roof });
      if (r(14730) < 0.16) {
        const pool = poolBehind(plans[0].ring, r);
        const [cx, cy] = centre(pool);
        if (pointInRing(cx, cy, ring) && toRing(cx, cy, ring) > poolClearance(pool, cx, cy)) plans[0].pool = pool;
      }
      if (r(14057) < 0.25) {
        const back = sb + houseDepth + 3;
        const off = right ? m - ww / 2 : m + ww / 2 - 3;
        const q = rect([A[0] + u[0] * off + v[0] * back, A[1] + u[1] * off + v[1] * back], u, v, 3, 3.5);
        if (within(q, ring)) plans.push({ ring: q, h: 2.6, building: 'shed' });
      }
      return plans;
    }
    if (l.label === 'works') {
      const gap = 5 + 3 * r(14058);
      const ww = L - 2 * gap;
      const sb = 8 + 4 * r(14059);
      let dd = Math.min(D - sb - 5, 28 + 17 * r(14060));
      if (dd < 12) dd = D - sb - 2;
      if (ww < 15 || dd < 10) return [];
      const q = rect([A[0] + u[0] * gap + v[0] * sb, A[1] + u[1] * gap + v[1] * sb], u, v, ww, dd);
      if (!within(q, ring)) return [];
      const roof = r(14062) < l.warmth ? 'sawtooth' : 'flat';
      return [{ ring: shapedPlan(q, l.label, roof, r, c.mmPerMetre), h: 6 + 2.5 * st, building: r(14061) < 0.4 ? 'warehouse' : 'industrial', roof }];
    }
    if (l.label === 'towers') {
      const slab = r(14063) < 0.4;
      let a = slab ? 36 + 14 * r(14064) : 18 + 6 * r(14064);
      let b = slab ? 14 + 2 * r(14065) : a;
      for (let tries = 0; tries < 2; tries++) {
        const cx = A[0] + u[0] * (L / 2) + v[0] * (D / 2);
        const cy = A[1] + u[1] * (L / 2) + v[1] * (D / 2);
        const q = rect([cx - u[0] * (a / 2) - v[0] * (b / 2), cy - u[1] * (a / 2) - v[1] * (b / 2)], u, v, a, b);
        if (within(q, ring)) {
          const footprint = shapedPlan(q, l.label, 'flat', r, c.mmPerMetre);
          if (clearOfTowers(footprint)) return [{ ring: footprint, h: st * style.floor, building: 'apartments', roof: 'flat', tower: true }];
        }
        a = b = 18;
      }
    }
    return [];
  }

  frontages(c, out, add, frontageOptions, plots);
  civicSites(out, c);
  const parish = parishChurch(out, c);
  if (parish) gardenPools.delete(parish);
  if (c.density && plots) {
    // Reserve all accepted sites before extending any of them. A deep house may take up
    // its own back garden, but it should never knock a neighbour out of the street front.
    const occupied = new Footprints();
    const extensions = new Footprints();
    const { buildings, tagged } = out;
    out.buildings = [];
    out.tagged = [];
    for (let i = 0; i < buildings.length; i++) {
      const use = tagged[i].building;
      const civic = use === worship || use === 'hospital' || use === 'civic';
      const plot = civic ? undefined : plots[i];
      if (plot?.empty) continue;
      const b = buildings[i], tag = tagged[i];
      let ring = b.shape[0].pts;
      if (plot && tag.building !== 'shed') {
        const tower = towers.has(i);
        const fits = (p: number[]) => simpleFootprint(p) && plot.fits(p) && c.ground.clear(p) && !laid.clash(p, i, i) && !extensions.clash(p) && (!tower || clearOfTowers(p, i));
        const full = footprintAtDensity(ring, plot.row, c.density.full, fits, plot.deepen);
        if (full !== ring) {
          // Find the room each plot has at full strength first. A house with little room
          // behind it then deepens gradually over the same slider range as its neighbours.
          const amount = c.density.amount(...centre(ring));
          if (amount === 1) ring = full;
          else {
            const blended = ring.map((v, k) => v + (full[k] - v) * amount);
            if (fits(blended)) {
              ring = blended;
              extensions.add(ring);
            }
          }
          extensions.add(full);
        }
        if (ring !== b.shape[0].pts) {
          b.shape[0].pts = ring;
          if (tower) reserveTower(i, ring);
          [tag.x, tag.y] = centre(ring);
          if (!inBox(tag.x, tag.y, 0)) b.context = true;
          else delete b.context;
        }
      }
      if (plot?.record) frontageOptions?.record?.push({ ...plot.record, ring });
      occupied.add(ring);
      out.buildings.push(b);
      out.tagged.push(tag);
    }
    c.laid = occupied;
  }
  // Density may vacate a plot or extend a house into the lawn. Check its final neighbours.
  for (const b of out.buildings) {
    const pts = gardenPools.get(b);
    if (!pts) continue;
    const [x, y] = centre(pts);
    if (c.ground.front(x, y) <= poolClearance(pts, x, y) || !c.ground.clear(pts) || c.laid.touches(pts)) continue;
    out.pools.push([{ pts, seam: new Uint8Array(pts.length / 2) }]);
    c.laid.add(pts);
  }
  return out;
}

/**
 * The footprint a church, school or hospital takes on its lot, or null where none fits; for a
 * church, whether the lot has room for a churchyard round it. `r` varies at the lot's middle.
 */
function landmarkRing(l: Lot, use: 'church' | 'school' | 'hospital', r: (salt: number) => number): { ring: number[]; yard?: boolean } | null {
  const ring = lotRing(l);
  const D = lotDepth(l);
  const { A, u, v, L } = frontOf(l);
  /** The first of some rectangles, centred on the front (along it, into the lot, set back, m), that fits on the lot. */
  const fit = (sizes: [number, number, number][]) => {
    for (const [along, into, back] of sizes) {
      if (along < 6 || into < 6) continue;
      const q = rect([A[0] + u[0] * (L - along) * 0.5 + v[0] * back, A[1] + u[1] * (L - along) * 0.5 + v[1] * back], u, v, along, into);
      if (within(q, ring)) return q;
    }
    return null;
  };
  if (use === 'church') {
    // A nave into a deep lot, or along a shallow one, or a chapel where only that fits.
    const nave = 12 + 3 * r(14043);
    const q = fit([
      [Math.min(L - 4, nave), Math.min(D - 4, 32), 2],
      [Math.min(L - 4, 30), Math.min(D - 1.5, 14), 0.5],
      [10, Math.min(D - 3, 20), 2],
      [Math.min(L - 3, 20), 10, 1],
    ]);
    if (q && (bestRect(q).rect?.L ?? 0) >= 16) return { ring: q, yard: ringArea(ring) > 2.2 * ringArea(q) };
    // In a row on a bend, the church takes the row's own strip.
    return ROWS.has(l.label) ? { ring: strip(l, 0.05, Math.min(1, 14 / l.depth)) } : null;
  }
  if (use === 'school') {
    // A hall set back on a deep lot; in a row, the row's own strip, three storeys and flat.
    const len = Math.min(L - 6, 50);
    const dep = Math.min(D - 6, 14);
    const F: [number, number] = [A[0] + u[0] * (L - len) * 0.5 + v[0] * 4, A[1] + u[1] * (L - len) * 0.5 + v[1] * 4];
    const q = len >= 20 && dep >= 9 ? rect(F, u, v, len, dep) : ROWS.has(l.label) ? strip(l, 0, Math.min(1, 12 / l.depth)) : null;
    return q && within(q, ring) ? { ring: q } : null;
  }
  // Only pinned: a broad block of four to six storeys set back from the street, flat for the helipad;
  // in a row, the row's own strip, as deep as the row allows.
  const q = fit([
    [Math.min(L - 6, 60), Math.min(D - 6, 30), 4],
    [Math.min(L - 4, 40), Math.min(D - 4, 22), 2],
  ]);
  const h = q && Math.abs(ringArea(q)) >= 400 ? q : ROWS.has(l.label) ? strip(l, 0, 1) : null;
  return h && within(h, ring) && Math.abs(ringArea(h)) >= 300 ? { ring: h } : null;
}

/** A landmark's own site: its footprint, the ground cleared round it, the path to its street or a fire station's apron, and how far it stands from where it was asked for. */
type Site = { schoolFront?: { street: number[]; segmentOffset: number; entrance: [number, number] }; ring: number[]; clear: number[]; yard: number[]; path: number[] | null; apron?: number[]; d: number };
/** What a site of its own can be put up as. */
type SiteUse = NonNullable<Lot['use']> | 'fire';
/** Footprints a landmark's own site tries, largest first: along the street and into the site, m. */
const SITE_SIZES: Record<SiteUse | 'castle' | 'pocketSquare' | 'memorial', [number, number][]> = {
  castle: [[24, 19], [20, 16], [16, 12]],
  pocketSquare: [[32, 28], [22, 20], [14, 14]],
  memorial: [[16, 14], [12, 12]],
  church: [[14, 30], [12, 24], [10, 18]],
  townhall: [[26, 18], [20, 15], [16, 12]],
  school: [[44, 14], [32, 12], [24, 11]],
  hospital: [[50, 24], [38, 20], [28, 18]],
  fire: [[24, 16], [18, 14], [14, 12]],
};
/** Depth of a fire station's apron between the kerb and its doors, m, where its engines stand. */
const APRON = 12;
/** Ground kept clear round a site's footprint, m, and the yard a church or school would like round it. */
const SITE_CLEAR = 2;
const SITE_YARD = 8;
/** Steps along the street between the positions a site tries, m. */
const SITE_STEP = 6;
/** A lot is taken over a site of its own unless the site stands this much nearer the pin, m. */
const SITE_SLACK = 25;
/** Street segments a site looks along, the nearest first. */
const SITE_STREETS = 4;

/** A rectangle round a footprint's own rectangle, grown by `m` on every side. */
const grown = (F: [number, number], u: [number, number], v: [number, number], w: number, d: number, m: number) =>
  rect([F[0] - (u[0] + v[0]) * m, F[1] - (u[1] + v[1]) * m], u, v, w + 2 * m, d + 2 * m);
/** A ring turned counter-clockwise, as footprints are. */
const ccw = (q: number[]) => {
  if (ringArea(q) >= 0) return q;
  const out: number[] = [];
  for (let i = q.length - 2; i >= 0; i -= 2) out.push(q[i], q[i + 1]);
  return out;
};

/**
 * Fill a compact monument site with paving, or just reserve the base on bare ground.
 * The four corners run counter-clockwise. Round and hexagonal sites leave the corners free.
 */
function courtRing(q: number[], sides: number): number[] {
  if (sides === 4) return q;
  const x = (q[0] + q[4]) / 2, y = (q[1] + q[5]) / 2;
  const ux = (q[2] - q[0]) / 2, uy = (q[3] - q[1]) / 2;
  const pts: number[] = [];
  for (let i = 0; i < sides; i++) {
    const a = 2 * Math.PI * i / sides, u = Math.cos(a), v = Math.sin(a);
    pts.push(x + ux * u - uy * v, y + uy * u + ux * v);
  }
  return pts;
}

/**
 * A site of its own for a landmark, where the town has no lot for it: a footprint square to one of
 * the streets nearest the point asked for, set back from it on free ground, with a path to it where
 * it stands back (or, for a fire station, an apron), as near the point as one fits within reach.
 * Null where none fits. A pin asks within `pinReach()`; the town, having chosen its point, nearer.
 */
function pinnedSite(p: { x: number; y: number }, use: keyof typeof SITE_SIZES, c: BuildContext, site?: { streets: Way[]; suitable: (ring: number[]) => boolean; court?: { width: number; sides: number } }, reach = pinReach(c.set.scale)): Site | null {
  const fire = use === 'fire';
  const [bx0, by0, bx1, by1] = c.box;
  type Seg = { street: number[]; segmentOffset: number; ax: number; ay: number; u: [number, number]; len: number; t: number; d: number; kerb: number };
  const segs: Seg[] = [];
  for (const w of site?.streets ?? c.ways) {
    if (w.kind !== 'road' && !(site && w.kind === 'path')) continue;
    for (let k = 2; k < w.pts.length; k += 2) {
      const ax = w.pts[k - 2], ay = w.pts[k - 1], dx = w.pts[k] - ax, dy = w.pts[k + 1] - ay;
      const len = Math.hypot(dx, dy);
      if (len < 1) continue;
      const u: [number, number] = [dx / len, dy / len];
      const t = Math.max(0, Math.min(len, (p.x - ax) * u[0] + (p.y - ay) * u[1]));
      const d = Math.hypot(ax + u[0] * t - p.x, ay + u[1] * t - p.y);
      // A fire station's engines need a street, not a lane.
      if (fire && (w.kind !== 'road' || w.bridge || w.cls === 'service' || w.sub === 'pedestrian')) continue;
      if (d < reach + 40) segs.push({ street: w.pts, segmentOffset: k - 2, ax, ay, u, len, t, d, kerb: w.width / 2 + (w.kind === 'road' ? pavementOf(w.cls) : 1) + 1 });
    }
  }
  segs.sort((a, b) => a.d - b.d);
  type Try = { seg: Seg; F: [number, number]; u: [number, number]; v: [number, number]; W: number; D: number; foot: [number, number]; front: [number, number]; back: number; kerb: number; d: number };
  const tries: Try[] = [];
  // Park edges and paths can be made of many short segments; all the nearby ones offer frontage.
  const nearby = site ? segs : segs.slice(0, SITE_STREETS);
  const court = site?.court;
  const sizes = court ? [[court.width, court.width]] : SITE_SIZES[use];
  sizes.forEach(([W, D], size) => {
    for (const g of nearby) {
      const n: [number, number] = [-g.u[1], g.u[0]];
      const toward = Math.sign((p.x - g.ax) * n[0] + (p.y - g.ay) * n[1]) || 1;
      const out = Math.abs((p.x - g.ax) * n[0] + (p.y - g.ay) * n[1]);
      for (const side of [toward, -toward]) {
        const v: [number, number] = [n[0] * side, n[1] * side];
        // Set back from the kerb, or standing back where the pin is, with a path out to the street.
        const backs = fire ? [g.kerb + APRON] : [g.kerb, g.kerb + 4, g.kerb + 10, Math.max(g.kerb, out - D / 2)];
        for (const back of new Set(backs))
          for (let o = site ? -Math.floor(reach / SITE_STEP) * SITE_STEP : -reach; o <= reach; o += SITE_STEP) {
            if (site && (g.t + o < 0 || g.t + o > g.len)) continue;
            const foot: [number, number] = [g.ax + g.u[0] * (g.t + o), g.ay + g.u[1] * (g.t + o)];
            const front: [number, number] = [foot[0] + v[0] * back, foot[1] + v[1] * back];
            const mx = front[0] + v[0] * D / 2, my = front[1] + v[1] * D / 2;
            if (mx < bx0 || mx > bx1 || my < by0 || my > by1) continue;
            const d = Math.hypot(mx - p.x, my - p.y);
            // The larger footprints win unless a smaller one stands much nearer.
            if (d < reach) tries.push({ seg: g, F: [front[0] - g.u[0] * W / 2, front[1] - g.u[1] * W / 2], u: g.u, v, W, D, foot, front, back, kerb: g.kerb, d: d + size * 10 });
          }
      }
    }
  });
  tries.sort((a, b) => a.d - b.d);
  for (const t of tries) {
    const ring = courtRing(ccw(rect(t.F, t.u, t.v, t.W, t.D)), court?.sides ?? 4);
    const clear = courtRing(ccw(grown(t.F, t.u, t.v, t.W, t.D, SITE_CLEAR)), court?.sides ?? 4);
    if (!c.occ.free(clear) || !c.ground.clear(ring) || !simpleFootprint(ring) || (site && !site.suitable(ring))) continue;
    // A fire station's engines stand on its apron, which must be free too.
    if (fire) {
      const apron = ccw(rect([t.front[0] - t.u[0] * t.W / 2 - t.v[0] * APRON, t.front[1] - t.u[1] * t.W / 2 - t.v[1] * APRON], t.u, t.v, t.W, APRON));
      if (!c.occ.free(apron) || !c.ground.clear(apron)) continue;
      const [rx, ry] = centre(ring);
      return { ring, clear, yard: clear, path: null, apron, d: Math.hypot(rx - p.x, ry - p.y) };
    }
    // Standing back from the street, it is reached by a path, which must be free too.
    let path: number[] | null = null;
    if (t.back - t.kerb > 2) {
      const lane = ccw(rect([t.front[0] - t.u[0] * 0.75, t.front[1] - t.u[1] * 0.75], t.u, [-t.v[0], -t.v[1]], 1.5, t.back - t.kerb));
      if (!c.occ.free(lane) || (site && !site.suitable(lane))) continue;
      path = [t.front[0], t.front[1], t.foot[0], t.foot[1]];
    }
    const yard = ccw(grown(t.F, t.u, t.v, t.W, t.D, SITE_YARD));
    const [rx, ry] = centre(ring);
    const g = t.seg;
    const schoolFront = use === 'school' ? { street: g.street, segmentOffset: g.segmentOffset, entrance: t.front } : undefined;
    return { ring, clear, yard, path, schoolFront, d: Math.hypot(rx - p.x, ry - p.y) };
  }
  return null;
}

/** Reserve a street-side site and connect its entrance to the pavement. */
function reserveSite(site: Site, clear: number[], c: BuildContext, town: Town): void {
  c.occ.take(clear);
  if (site.path) {
    const way: Way = { pts: site.path, kind: 'path', cls: 'footway', width: 0 };
    town.ways.push(way);
    c.occ.way({ ...way, width: 1.5 }, 0.5);
  }
}

/** Put up a landmark on its own site, keeping the ground round it clear of lots and houses; where it stands. */
function buildSite(site: Site, use: SiteUse, c: BuildContext, town: Town, pinId: string | null = null): [number, number] {
  const { occ, style } = c;
  const [cx, cy] = centre(site.ring);
  const r = (salt: number) => c.vary(cx, cy, salt);
  const seam = (q: number[]) => new Uint8Array(q.length / 2);
  // A churchyard or school ground round it where there is room; else just the ground it needs.
  const yard = (use === 'church' || use === 'school') && occ.free(site.yard) && c.ground.clear(site.yard);
  reserveSite(site, yard ? site.yard : site.clear, c, town);
  if (site.apron) c.occ.take(site.apron);
  if (yard) town.landuse.push({ shape: [{ pts: site.yard, seam: seam(site.yard) }], cls: use === 'church' ? 'cemetery' : 'school' });
  const worship = style.id === 'arid' ? 'mosque' : style.id === 'eastAsian' ? 'temple' : 'church';
  const plan = {
    church: { h: 13 + 4 * r(14092), building: worship, roof: undefined, poi: undefined },
    townhall: { h: (3 + Math.round(r(14095))) * style.floor, building: 'civic', roof: undefined, poi: 'town_hall' },
    school: { h: (2 + Math.round(r(14094))) * style.floor, building: 'school', roof: 'flat', poi: undefined },
    hospital: { h: (4 + Math.round(2 * r(14093))) * style.floor, building: 'hospital', roof: 'flat', poi: 'hospital' },
    fire: { h: (1.6 + 0.6 * r(14210)) * style.floor, building: 'civic', roof: 'flat', poi: 'fire_station' },
  }[use];
  const building: Building = { shape: [{ pts: site.ring, seam: seam(site.ring) }], h: plan.h, min: 0 };
  if (site.schoolFront) building.school = { host: 'street', pinId, yard: yard ? site.yard : null, footway: site.path, ...site.schoolFront };
  town.buildings.push(building);
  town.tagged.push({ x: cx, y: cy, building: plan.building, roof: plan.roof, from: 'image' });
  if (plan.poi) town.pois.push({ x: cx, y: cy, cls: plan.poi, sub: plan.poi === 'town_hall' ? 'townhall' : plan.poi });
  return [cx, cy];
}

/** A basin or plinth fits inside one pedestrian square, apart from paths and other monuments (but `self`, being moved). */
function monumentInSquare(p: { x: number; y: number }, c: BuildContext, town: Town, visible?: (x: number, y: number) => boolean, self?: object, reach = pinReach(c.set.scale), size = { footprint: 8, height: 7 }) {
  let best: { plaza: number; x: number; y: number } | undefined;
  let distance = reach;
  for (const sq of c.plazas) {
    const outer = sq[0].pts;
    if (!pointInRing(p.x, p.y, outer) && toRing(p.x, p.y, outer) > distance) continue;
    const r = bestRect(outer).rect;
    if (!r || r.w < size.footprint) continue;
    const plaza = town.plazas.indexOf(sq);
    // Search out from the click as well as the middle, including small squares with a path across them.
    for (const [cx, cy] of [[p.x, p.y], [r.cx, r.cy]])
      for (const dx of [0, -3, 3, -6, 6, -9, 9, -12, 12])
        for (const dy of [0, -3, 3, -6, 6, -9, 9, -12, 12]) {
          const x = cx + dx, y = cy + dy, d = Math.hypot(x - p.x, y - p.y);
          if (d >= distance || c.ground.front(x, y) < size.footprint / 2) continue;
          const under = c.ground.under(x, y);
          if (under && under !== 'a square') continue;
          if (town.squareMonuments?.some(m => m !== self && Math.hypot(x - m.x, y - m.y) < (size.footprint + (m.pin ? MONUMENT_SIZE[m.kind].footprint : 8)) / 2 + 1)) continue;
          const ring = corners({ ...r, cx: x, cy: y, w: size.footprint, L: size.footprint });
          if (!printableSite(c.cam, ring, size.height) || !containsSite(sq, ring) || c.ground.crossesStream(ring)) continue;
          if (visible && !visible(x, y)) continue;
          best = { plaza, x, y };
          distance = d;
        }
  }
  return best;
}

/** After the skyline is known, shift an obscured monument to a visible spot on its own square, or drop one of the town's own that no spot shows. */
export function revealMonuments(town: Town, c: BuildContext, pins: readonly PlacedPin[], set: Settings): void {
  if (!town.squareMonuments?.length) return;
  const { cam } = c;
  const view = streetView(town, { cam, set }, 4);
  const visible = (x: number, y: number) => [-2, 0, 2].every(d => view(x + cam.cb * d, y - cam.sb * d, 0.5));
  const pinsById = new Map(pins.map(p => [p.id, p]));
  town.squareMonuments = town.squareMonuments.map(m => ({ ...m }));
  const hidden = new Set<object>();
  for (const m of town.squareMonuments) {
    if (m.surround || visible(m.x, m.y)) continue;
    // A pinned monument looks round its pin; the town's own round where it stands, on its own square.
    const from = m.pin ? pinsById.get(m.pin) : { x: m.x, y: m.y };
    if (!from) continue;
    const site = monumentInSquare(from, { ...c, plazas: [town.plazas[m.plaza]] }, town, visible, m, pinReach(c.set.scale), m.pin ? MONUMENT_SIZE[m.kind] : undefined);
    if (site) { m.x = site.x; m.y = site.y; }
    // The town puts up no monument no one would see; its square stays.
    else if (!m.pin) hidden.add(m);
  }
  if (hidden.size) town.squareMonuments = town.squareMonuments.filter(m => !hidden.has(m));
}

/**
 * A keep gets its own street frontage; a basin or plinth can make a pocket square if none is
 * available. For a pin (`id`), within its reach; for the town's own keep, within `reach`.
 */
function placeCatalogueLandmark(p: { x: number; y: number; id?: string }, kind: 'castle' | 'fountain' | 'statue', c: BuildContext, town: Town, suitable: (ring: number[]) => boolean, reach = pinReach(c.set.scale)): boolean {
  const size = kind === 'castle' ? undefined : MONUMENT_SIZE[kind];
  let monument = size && monumentInSquare(p, c, town, undefined, undefined, reach, size);
  const surrounds = ['square', 'round', 'hexagon', 'none'] as const;
  const surround = size && !monument ? surrounds[Math.floor(c.vary(p.x, p.y, 31050) * surrounds.length)] : undefined;
  if (!monument) {
    const keep = kind === 'castle';
    const court = size && { width: surround === 'none' ? size.footprint : size.court, sides: surround === 'square' ? 4 : surround === 'hexagon' ? 6 : 32 };
    const find = (streets: Way[]) => pinnedSite(p, keep ? 'castle' : 'pocketSquare', c, {
      streets, court,
      suitable: ring => printableSite(c.cam, ring, size?.height ?? KEEP_HEIGHT + 10) && suitable(ring),
    }, reach);
    let site = find(town.ways);
    if (!site) {
      // A keep or a pocket square may open straight onto a public park, reached on foot across the grass.
      // The site and any short approach stay on the dry plot outside its boundary.
      const edges: Way[] = [];
      for (const park of c.parks) for (const { pts } of park) {
        if (toRing(p.x, p.y, pts) < reach)
          edges.push({ pts: [...pts, pts[0], pts[1]], kind: 'path', cls: 'footway', width: 0 });
      }
      if (edges.length) site = find(edges);
    }
    if (!site) return false;
    reserveSite(site, site.clear, c, town);
    const [x, y] = centre(site.ring);
    const shape = [{ pts: site.ring, seam: new Uint8Array(site.ring.length / 2) }];
    if (keep) {
      town.buildings.push({ shape, h: KEEP_HEIGHT, min: 0, ...(p.id ? { castlePin: p.id } : { keep: true }) });
      town.tagged.push({ x, y, building: 'civic', roof: 'flat', from: 'image' });
      town.pois.push({ x, y, cls: 'castle', sub: 'castle' });
      return true;
    }
    // Keep the court centred on its monument. Only existing public squares can host a second pin.
    const plaza = town.plazas.push(shape) - 1;
    monument = { plaza, x, y };
  }
  if (kind !== 'castle') (town.squareMonuments ??= []).push({ ...(p.id && { pin: p.id }), surround, kind, ...monument });
  return true;
}

/** The lot use each kind of pinned landmark takes. */
const PINNED_USE: Partial<Record<PinKindId, Lot['use']>> = { worship: 'church', townhall: 'townhall', school: 'school', hospital: 'hospital' };
/** The frontage each pinned landmark needs, m; a school or hospital in a row makes do with less. */
const PINNED_FRONT: Record<NonNullable<Lot['use']>, [number, number]> = { church: [22, 22], townhall: [18, 18], school: [40, 28], hospital: [44, 30] };

/**
 * Lots made over into landmarks: pinned ones first, on the lots nearest their pins or on sites of their own (`pinnedSite()`); then a church beside every square of the old town, rows or blocks,
 * and one in every parish of built town that has none near; a town hall on the largest square
 * with lots beside it, or else at the middle of the main core;
 * a school beside each large park in suburbs and rows. A landmark takes a run of neighbouring
 * lots on one side, merged until its frontage is long enough.
 */
export function landmarks(blocks: Block[], c: BuildContext, town?: Town): string[] {
  const made: string[] = [];
  const { vary } = c;
  const amount = c.amenity ?? (() => 1);
  let openGround: ((ring: number[]) => boolean) | undefined;
  const pinnedLots = new Footprints();
  // Every lot once, with where it is, filed by 50 m cell; `live` holds those not yet merged away.
  type Entry = { b: Block; l: Lot; at: [number, number] };
  // Only lots on the ground that shows: a landmark laid out of sight is no landmark.
  const [bx0, by0, bx1, by1] = c.box;
  const entries: Entry[] = blocks
    .flatMap((b) => b.lots.map((l) => ({ b, l, at: centre(lotRing(l)) })))
    .filter(({ at: [x, y] }) => x >= bx0 && x <= bx1 && y >= by0 && y <= by1);
  const live = new Set(entries.map((x) => x.l));
  const open = (x: Entry) => live.has(x.l) && !x.l.use;
  /** Whether a lot's front runs straight, within a metre of its chord, so a church or school fits square on it. */
  const straight = (x: Entry) => {
    const o = x.l.o;
    const n = o.length;
    const L = Math.hypot(o[n - 2] - o[0], o[n - 1] - o[1]) || 1;
    for (let k = 2; k < n - 2; k += 2) if (Math.abs((o[k] - o[0]) * (o[n - 1] - o[1]) - (o[k + 1] - o[1]) * (o[n - 2] - o[0])) / L > 1) return false;
    return true;
  };
  const homely = (x: Entry) => x.l.label !== 'works' && x.l.label !== 'towers';
  const CELL = 50;
  const grid = new Map<number, Entry[]>();
  const id = (i: number, j: number) => (i + 32768) * 65536 + j + 32768;
  for (const x of entries) {
    const k = id(Math.floor(x.at[0] / CELL), Math.floor(x.at[1] / CELL));
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(x);
  }
  /** Open lots whose middles are within `d` of a ring's outline, nearest first: each stretch of the outline measured only to the lots in the cells beside it. */
  const beside = (ring: number[], d: number, want: (x: Entry) => boolean) => {
    const dist = new Map<Entry, number>();
    for (let a = 0, b = ring.length - 2; a < ring.length; b = a, a += 2) {
      const [ax, ay, bx, by] = [ring[b], ring[b + 1], ring[a], ring[a + 1]];
      const dx = bx - ax;
      const dy = by - ay;
      const l2 = dx * dx + dy * dy || 1;
      for (let i = Math.floor((Math.min(ax, bx) - d) / CELL); i <= Math.floor((Math.max(ax, bx) + d) / CELL); i++)
        for (let j = Math.floor((Math.min(ay, by) - d) / CELL); j <= Math.floor((Math.max(ay, by) + d) / CELL); j++)
          for (const x of grid.get(id(i, j)) ?? []) {
            const t = Math.max(0, Math.min(1, ((x.at[0] - ax) * dx + (x.at[1] - ay) * dy) / l2));
            const e = Math.hypot(x.at[0] - ax - dx * t, x.at[1] - ay - dy * t);
            if (e < d && e < (dist.get(x) ?? Infinity)) dist.set(x, e);
          }
    }
    return [...dist].filter(([x]) => open(x) && want(x)).map(([x, e]) => ({ ...x, d: e })).sort((p, q) => p.d - q.d);
  };
  /** Merge a lot with its neighbours on the same side until its frontage is at least `need`. */
  const run = (b: Block, l: Lot, need: number, use: Lot['use'], fits?: (m: Lot) => boolean): Lot | null => {
    let m = l;
    const take = [l];
    for (let k = 1; k <= 6 && frontage(m) < need; k++) {
      const after = b.lots.find((x) => x.side === l.side && x.index === take[take.length - 1].index + 1 && !x.use);
      const before = b.lots.find((x) => x.side === l.side && x.index === take[0].index - 1 && !x.use);
      if (after && (k % 2 || !before)) {
        m = merge(m, after);
        take.push(after);
      } else if (before) {
        m = merge(before, m);
        take.unshift(before);
      } else break;
    }
    // Only ground a lot may take: a landmark refused later would leave the town without it.
    if (frontage(m) < need || !c.occ.free(lotRing(m), LOT) || (fits && !fits(m))) return null;
    m.index = take[0].index;
    m.use = use;
    for (const t of take) live.delete(t);
    b.lots = b.lots.filter((x) => !take.includes(x));
    b.lots.push(m);
    b.lots.sort((p, q) => p.side - q.side || p.index - q.index);
    return m;
  };
  const churches: [number, number][] = [];
  const schools: [number, number][] = [];
  const hospitals: [number, number][] = [];
  const fires: [number, number][] = [];
  const near = (list: [number, number][], x: number, y: number, d: number) => list.some(([px, py]) => Math.hypot(px - x, py - y) < d);
  const h = c.homes;
  /** The settlement a site serves: the one it stands in, or the nearest across a street. */
  const home = (x: number, y: number) => (h ? settlementNear(h, x, y, 60) : undefined);
  /** Settlements with a town hall; −1 stands for the whole town where there is no plan of homes. */
  const halls = new Set<number>();
  /** The settlement a town hall at a point would serve, or null where it has one or wants none: one per village and up. */
  const hallFor = (x: number, y: number): number | null => {
    if (!h) return halls.has(-1) ? null : -1;
    const s = home(x, y);
    if (!s || halls.has(s.id) || s.rank < 1) return null;
    return s.rank === 1 && vary(s.core[0], s.core[1], 14206) >= VILLAGE_HALL ? null : s.id;
  };

  // Pinned landmarks first; the town's own then keep clear of them. Each takes the open lot
  // nearest its pin on which its building fits, or, where no lot will do or a site of its own
  // would stand much nearer the pin, a site of its own cleared beside the nearest street.
  const reach = pinReach(c.set.scale);
  const landmarkFits = (use: NonNullable<Lot['use']>) => (m: Lot) => {
    if (use === 'townhall') return true;
    const [mx, my] = centre(lotRing(m));
    // The tests putting it up will make: a simple ring, clear of open land and streams.
    const q = landmarkRing(m, use, (salt) => c.vary(mx, my, salt));
    return !!q && simpleFootprint(q.ring) && c.ground.clear(q.ring);
  };
  for (const p of pinsAt(c.pins, 'site')) {
    if (town && (p.kind === 'castle' || p.kind === 'fountain' || p.kind === 'statue')) {
      const clear = openGround ??= siteGround(town, c);
      const suitable = (ring: number[]) => !pinnedLots.touches(ring) && clear(ring);
      if (placeCatalogueLandmark(p, p.kind, c, town, suitable)) made.push(p.id);
      continue;
    }
    if (p.kind === 'fire') {
      // The town's own keep clear of a pinned station, wherever it ends up: on a site of its own here, or in a building later.
      fires.push([p.x, p.y]);
      const site = town ? pinnedSite(p, 'fire', c) : null;
      if (site && town) {
        buildSite(site, 'fire', c, town);
        made.push(p.id);
      }
      continue;
    }
    const use = PINNED_USE[p.kind];
    if (!use) continue;
    const d = (x: Entry) => Math.hypot(x.at[0] - p.x, x.at[1] - p.y);
    const site = town ? pinnedSite(p, use, c) : null;
    // A town hall on a lot is put up as the lot's ordinary building would be, which may not come; it prefers a site of its own.
    const by = use === 'townhall' && site ? [] : entries.filter((x) => open(x) && d(x) < reach && (!site || d(x) < site.d + SITE_SLACK)).sort((a, b) => d(a) - d(b));
    let at: [number, number] | null = null;
    for (const x of by.slice(0, 16)) {
      if (!open(x)) continue;
      const m = run(x.b, x.l, PINNED_FRONT[use][ROWS.has(x.l.label) ? 1 : 0], use, landmarkFits(use));
      if (!m) continue;
      const ring = lotRing(m);
      if (use === 'school') m.schoolPin = p.id;
      pinnedLots.add(ring);
      at = centre(ring);
      break;
    }
    if (!at && site && town) at = buildSite(site, use, c, town, p.id);
    if (!at) continue;
    made.push(p.id);
    if (use === 'church') churches.push(at);
    else if (use === 'townhall') halls.add(home(...at)?.id ?? -1);
    else if (use === 'school') schools.push(at);
    else hospitals.push(at);
  }

  // Squares, the largest first: a church beside each in town, and its settlement's town hall beside the largest.
  const squares = c.plazas.map((s) => ({ s, area: ringArea(s[0].pts) })).filter((q) => q.area >= 600);
  squares.sort((a, b) => b.area - a.area);
  for (const { s } of squares) {
    const ring = s[0].pts;
    const by = beside(ring, 40, homely);
    if (!by.length) continue;
    const [sx, sy] = centre(ring);
    const f = amount(sx, sy);
    let church: Lot | null = null;
    if (by[0].l.label !== 'suburb' && !leftOut(vary(sx, sy, 14201), f) && !near(churches, sx, sy, apart(CHURCH_SPACING, f))) {
      church = run(by[0].b, by[0].l, 22, 'church');
      if (church) churches.push(centre(lotRing(church)));
    }
    const hall = hallFor(sx, sy);
    if (hall !== null && !leftOut(vary(sx, sy, 14202), f)) {
      const at = church ? centre(lotRing(church)) : null;
      const lot = by.find((x) => open(x) && (!at || Math.hypot(x.at[0] - at[0], x.at[1] - at[1]) > 30));
      if (lot && run(lot.b, lot.l, 18, 'townhall')) halls.add(hall);
    }
  }
  // With no square to stand on, a town hall stands nearest the middle of its settlement's core.
  const centres: [number, number][] = h
    ? h.settlements.filter((s) => s.rank >= 1).sort((a, b) => b.homes - a.homes || a.id - b.id).map((s) => s.core)
    : c.cores.slice(0, 1);
  for (const [mx, my] of centres) {
    const hall = hallFor(mx, my);
    if (hall === null || leftOut(vary(mx, my, 14202), amount(mx, my))) continue;
    const d = (x: Entry) => Math.hypot(x.at[0] - mx, x.at[1] - my);
    const by = entries.filter((x) => open(x) && homely(x) && d(x) < HALL_REACH).sort((a, b) => d(a) - d(b));
    for (const x of by.slice(0, 8)) if (run(x.b, x.l, 18, 'townhall')) {
      halls.add(hall);
      break;
    }
  }
  if (!h) return made;

  // The town's own churches, schools, hospitals and fire stations, each chosen to serve the homes
  // that show, as real towns are served (docs/plans/image-auto-placement.md §5).
  const showsAt = (x: number, y: number) => c.cam.panelAtGround(x, y) >= 0;
  const lots = entries.filter(homely);
  /**
   * A site's value: the share of a whole site's homes it would serve beyond those served already,
   * or −1 where it may not be one. Where the town provides more, each site serves fewer homes.
   */
  const serving = (cover: Coverage, x: number, y: number, reach: number, homes: number, s: Settlement) => {
    const f = amount(x, y);
    if (f <= 0) return -1;
    const gain = cover.gain(x, y, apart(reach, f), homes / f);
    // A settlement too small to fill a whole site still gets one when it is big enough at all.
    return gain > 0 && gain >= Math.min(homes / 4 / f, s.seen / 2) ? (gain * f) / homes : -1;
  };
  /** Count the homes a new site serves as served. */
  const serve = (cover: Coverage, [x, y]: [number, number], reach: number, homes: number) => {
    const f = amount(x, y);
    cover.serve(x, y, apart(reach, f), homes / Math.max(f, 1e-9));
  };
  /** Sites of their own where no lot will do: at the homes cells that most want one, as near them as a site fits. */
  const ownSites = (use: 'church' | 'school' | 'hospital' | 'fire', cover: Coverage, reach: number, homes: number, least: number, apartBy: number, list: [number, number][], tries = 12) => {
    if (!town) return;
    const cells: [number, number, Settlement][] = [];
    for (let k = 0; k < h.homes.length; k++) {
      const sid = h.settlement[k];
      if (!h.view[k] || sid < 0 || h.settlements[sid].homes < least) continue;
      const i = k % h.W, j = (k - i) / h.W;
      cells.push([h.x0 + (i + 0.5) * h.cell, h.y0 + (j + 0.5) * h.cell, h.settlements[sid]]);
    }
    choose(cells, ([x, y, s]) => (near(list, x, y, apart(apartBy, amount(x, y))) ? -1 : serving(cover, x, y, reach, homes, s)), ([x, y]) => {
      if (tries-- <= 0) return false;
      const site = pinnedSite({ x, y }, use, c, undefined, 60);
      if (!site) return false;
      const at = buildSite(site, use, c, town);
      list.push(at);
      serve(cover, at, reach, homes);
      return true;
    }, 0);
  };

  // Places of worship: wherever homes are, more often in the old fabric and beside squares.
  const worshipCover = new Coverage(h, true);
  const worshipReach = (label: Label | null) => (label === 'suburb' ? WORSHIP_REACH[1] : WORSHIP_REACH[0]);
  for (const at of churches) serve(worshipCover, at, worshipReach(labelAt(c.z, ...at)), WORSHIP_HOMES);
  const bySquare = new Set(squares.flatMap(({ s }) => beside(s[0].pts, 60, homely).map((x) => x.l)));
  const worshipPrefer: Partial<Record<Label, number>> = { old: 0.6, rows: 0.3, blocks: 0.1, suburb: -0.2 };
  choose(lots, (x) => {
    const [px, py] = x.at;
    const s = home(px, py);
    if (!open(x) || !s || s.homes < 40 || near(churches, px, py, apart(CHURCH_SPACING, amount(px, py)))) return -1;
    const gain = serving(worshipCover, px, py, worshipReach(x.l.label), WORSHIP_HOMES, s);
    if (gain < 0) return -1;
    const core = Math.hypot(px - s.core[0], py - s.core[1]);
    return gain + (worshipPrefer[x.l.label] ?? 0) + (straight(x) ? 0.3 : 0) + (bySquare.has(x.l) ? 0.5 : 0) + 0.3 * Math.max(0, 1 - core / 600) + (showsAt(px, py) ? 0.5 : 0);
  }, (x) => {
    const ch = run(x.b, x.l, 22, 'church');
    if (!ch) return false;
    const at = centre(lotRing(ch));
    churches.push(at);
    serve(worshipCover, at, worshipReach(x.l.label), WORSHIP_HOMES);
    return true;
  }, 0);
  ownSites('church', worshipCover, WORSHIP_REACH[0], WORSHIP_HOMES, 40, CHURCH_SPACING, churches);

  // Schools: a walk from home, beside a park for their pitch where one is near.
  const schoolCover = new Coverage(h, true, c.schoolCatchments);
  for (const at of schools) serve(schoolCover, at, SCHOOL_REACH, SCHOOL_HOMES);
  const byPark = new Set(c.parks.filter((p) => ringArea(p[0].pts) >= 10000).flatMap((p) => beside(p[0].pts, 50, () => true).map((x) => x.l)));
  const schoolPrefer: Partial<Record<Label, number>> = { suburb: 0.2, rows: 0.2, blocks: 0.1, old: -0.3 };
  choose(lots.filter((x) => x.l.label in schoolPrefer), (x) => {
    const [px, py] = x.at;
    const s = home(px, py);
    if (!open(x) || !s || s.homes < SCHOOL_LEAST || near(schools, px, py, apart(SCHOOL_SPACING / 2, amount(px, py)))) return -1;
    const gain = serving(schoolCover, px, py, SCHOOL_REACH, SCHOOL_HOMES, s);
    return gain < 0 ? -1 : gain + schoolPrefer[x.l.label]! + (byPark.has(x.l) ? 0.6 : 0) + (straight(x) ? 0.2 : 0) + (showsAt(px, py) ? 0.5 : 0);
  }, (x) => {
    const m = run(x.b, x.l, ROWS.has(x.l.label) ? 28 : 40, 'school', landmarkFits('school'));
    if (!m) return false;
    const at = centre(lotRing(m));
    schools.push(at);
    serve(schoolCover, at, SCHOOL_REACH, SCHOOL_HOMES);
    return true;
  }, 0);
  ownSites('school', schoolCover, SCHOOL_REACH, SCHOOL_HOMES, SCHOOL_LEAST, SCHOOL_SPACING / 2, schools);

  // Hospitals: rare, as real towns have them, on a main street between the core and the edge.
  let expected = 0;
  for (let k = 0; k < h.homes.length; k++) if (h.view[k] && h.homes[k]) {
    const i = k % h.W, j = (k - i) / h.W;
    expected += (h.homes[k] * amount(h.x0 + (i + 0.5) * h.cell, h.y0 + (j + 0.5) * h.cell)) / HOSPITAL_HOMES;
  }
  let wanted = Math.floor(expected) + (hash(0, 0, c.set.seed, 14207) < expected % 1 ? 1 : 0) - hospitals.length;
  const main = (x: number, y: number) => MAIN.has(c.ground.frontage(x, y, 40)?.cls ?? '');
  const hospitalPrefer: Partial<Record<Label, number>> = { blocks: 0.3, towers: 0.3, suburb: 0.1, rows: 0 };
  if (wanted > 0) {
    choose(lots.filter((x) => x.l.label in hospitalPrefer), (x) => {
      const [px, py] = x.at;
      const s = home(px, py);
      if (!open(x) || !s || near(hospitals, px, py, apart(HOSPITAL_SPACING, amount(px, py)))) return -1;
      const core = Math.hypot(px - s.core[0], py - s.core[1]);
      return 1 + hospitalPrefer[x.l.label]! + (main(px, py) ? 0.6 : 0) + (core > 300 && core < 1500 ? 0.4 : 0) + (showsAt(px, py) ? 0.8 : 0);
    }, (x) => {
      const m = run(x.b, x.l, PINNED_FRONT.hospital[ROWS.has(x.l.label) ? 1 : 0], 'hospital', landmarkFits('hospital'));
      if (m) {
        hospitals.push(centre(lotRing(m)));
        wanted--;
      }
      return !!m;
    }, 0, wanted);
  }
  // Where no lot will do, a site of its own beside a main street that shows.
  if (wanted > 0 && town) {
    const spots: [number, number, number][] = [];
    for (const w of c.ways) {
      if (w.kind !== 'road' || w.bridge || !MAIN.has(w.cls)) continue;
      walk(w.pts, 30, 60, 0, (x, y) => {
        const s = home(x, y);
        if (!s || !showsAt(x, y) || labelAt(c.z, x, y) === 'old') return;
        const core = Math.hypot(x - s.core[0], y - s.core[1]);
        spots.push([x, y, core > 300 && core < 1500 ? 1 : 0]);
      });
    }
    let tries = 8;
    choose(spots, ([x, y, v]) => (near(hospitals, x, y, apart(HOSPITAL_SPACING, amount(x, y))) ? -1 : 1 + v), ([x, y]) => {
      if (tries-- <= 0) return false;
      const site = pinnedSite({ x, y }, 'hospital', c, undefined, 60);
      if (site) hospitals.push(buildSite(site, 'hospital', c, town));
      return !!site;
    }, 0, wanted);
  }

  // Fire stations: within a short drive of every home, beside a street their engines can use.
  const fireCover = new Coverage(h, true);
  for (const at of fires) serve(fireCover, at, FIRE_REACH, FIRE_HOMES);
  const verges: [number, number, boolean][] = [];
  for (const w of c.ways) {
    if (w.kind !== 'road' || w.bridge || !FIRE_STREETS.has(w.cls)) continue;
    walk(w.pts, 20, 40, 0, (x, y) => {
      if (showsAt(x, y)) verges.push([x, y, MAIN.has(w.cls)]);
    });
  }
  let fireTries = 24;
  choose(verges, ([x, y, busy]) => {
    const s = home(x, y);
    if (!s || s.homes < FIRE_LEAST || near(fires, x, y, apart(FIRE_SPACING, amount(x, y)))) return -1;
    const gain = serving(fireCover, x, y, FIRE_REACH, FIRE_HOMES, s);
    return gain < 0 ? -1 : gain + (busy ? 0.2 : 0) + (labelAt(c.z, x, y) === 'old' ? -0.5 : 0);
  }, ([x, y]) => {
    if (!town || fireTries-- <= 0) return false;
    const site = pinnedSite({ x, y }, 'fire', c, undefined, 40);
    if (!site) return false;
    const at = buildSite(site, 'fire', c, town);
    fires.push(at);
    serve(fireCover, at, FIRE_REACH, FIRE_HOMES);
    return true;
  }, 0);
  if (town) {
    const lots = new Footprints();
    for (const b of blocks) for (const l of b.lots) if (l.use) lots.add(lotRing(l));
    const clear = openGround ??= siteGround(town, c);
    const suitable = (ring: number[]) => !lots.touches(ring) && clear(ring);
    townKeeps(blocks, c, town, suitable);
    townMonuments(blocks, c, town, suitable);
  }
  return made;
}

/** The chance a settlement with old town has a castle keep, by style, and the least distance between two, m. Hand estimates until the amenity lab learns them (§8.2 of docs/plans/image-auto-placement.md). */
const KEEP_ODDS: Partial<Record<Style['id'], number>> = { central: 0.6, alpine: 0.5, british: 0.5, french: 0.5, eastern: 0.4, mediterranean: 0.4, nordic: 0.25, dutch: 0.2, arid: 0.2, eastAsian: 0.2, generic: 0.3 };
const KEEP_SPACING = 3000;
/** A keep's height, m. */
const KEEP_HEIGHT = 16;

/**
 * The town's own castle keeps (§8.2 of docs/plans/image-auto-placement.md): only in the styles
 * that have castles, only where a settlement has old town, at most one to 3 km. Each stands
 * freely in a roomy courtyard of the old town or its rows, or on a site of its own at the old
 * town's edge, where it looks out over open land, water or a park; where the picture is dark,
 * as a keep's mass is, more readily.
 */
function townKeeps(blocks: Block[], c: BuildContext, town: Town, suitable: (ring: number[]) => boolean): void {
  const h = c.homes;
  const odds = KEEP_ODDS[c.style.id] ?? 0;
  if (!h || !odds) return;
  const amount = c.amenity ?? (() => 1);
  const keeps: [number, number][] = town.pois.filter(p => p.cls === 'castle').map(p => [p.x, p.y]);
  const dark = (x: number, y: number) => {
    const t = toneAt(c.target, c.cam.sx(x, y), c.cam.sy(x, y, 0));
    return t === null ? 0 : (c.fit?.weight(x, y) ?? c.set.likeness) * (0.5 - t);
  };
  type Spot = { x: number; y: number; v: number; court?: number[] };
  for (const s of [...h.settlements].sort((a, b) => b.seen - a.seen || a.id - b.id)) {
    const f = amount(...s.core);
    if (s.seen <= 0 || !(s.fabric.old ?? 0) || f <= 0 || leftOut(c.vary(...s.core, 14224), Math.min(1, odds * f))) continue;
    const spots: Spot[] = [];
    // Courtyards of its old town and rows roomy enough for a keep standing free.
    for (const { court, label } of blocks) {
      if (!court || (label !== 'old' && label !== 'rows')) continue;
      const [x, y] = centre(court);
      if (settlementNear(h, x, y, 50) !== s || labelAt(c.z, x, y) !== label || (label === 'rows' && c.vary(x, y, 14740) >= 0.5)) continue;
      if (!pointInRing(x, y, court) || c.ground.front(x, y) > 75 || toRing(x, y, court) - 2 < Math.hypot(8, 6)) continue;
      const axis = bestRect(court).rect;
      if (!axis) continue;
      const large = toRing(x, y, court) - 2 >= Math.hypot(10.5, 8);
      const q = ccw(corners({ ...axis, cx: x, cy: y, L: large ? 21 : 16, w: large ? 16 : 12 }));
      if (!printableSite(c.cam, q, KEEP_HEIGHT + 10) || !c.occ.free(q) || !c.ground.clear(q) || !suitable(q)) continue;
      spots.push({ x, y, v: 1 + 2 * dark(x, y), court: q });
    }
    // The old town's edge, looking out over open land, water or a park.
    for (let k = 0; k < h.homes.length; k += 2) {
      if (h.settlement[k] !== s.id || !h.view[k] || h.edge[k] > 60) continue;
      const i = k % h.W, j = (k - i) / h.W;
      const x = h.x0 + (i + 0.5) * h.cell, y = h.y0 + (j + 0.5) * h.cell;
      if (labelAt(c.z, x, y) !== 'old') continue;
      let open = 0, water = 0;
      for (let a = 0; a < 8; a++) {
        const l = labelAt(c.z, x + 60 * Math.cos((a * Math.PI) / 4), y + 60 * Math.sin((a * Math.PI) / 4));
        if (l === 'water') water++;
        else if (l && !BUILT.has(l)) open++;
      }
      if (open + water) spots.push({ x, y, v: 0.8 + (water ? 0.3 : 0) + 2 * dark(x, y) });
    }
    let tries = 6;
    choose(spots, ({ x, y, v }) => (keeps.some(([a, b]) => Math.hypot(a - x, b - y) < apart(KEEP_SPACING, amount(x, y))) ? -1 : v), ({ x, y, court }) => {
      if (tries-- <= 0) return false;
      if (court) {
        c.occ.take(court);
        town.buildings.push({ shape: [{ pts: court, seam: new Uint8Array(court.length / 2) }], h: KEEP_HEIGHT, min: 0, keep: true });
        town.tagged.push({ x, y, building: 'civic', roof: 'flat', from: 'image' });
        town.pois.push({ x, y, cls: 'castle', sub: 'castle' });
      } else if (!placeCatalogueLandmark({ x, y }, 'castle', c, town, suitable, 60)) return false;
      keeps.push([x, y]);
      return true;
    }, 0, 1);
  }
}

/** Straight streets this long or longer that end in a T close the view with a monument, as many of them as this; and how far beyond the junction the pocket square stands, m. */
const VIEW_STREET = 200;
const VIEW_SHARE = 0.6;
const VIEW_BEYOND = 22;
/** A street carries straight on through a junction where its next stretch turns less than this (the cosine of about 15°). */
const STRAIGHT_ON = 0.966;
/** The share of town halls with no square that get one in front with a monument, and of village churches with a memorial beside them, by style. */
const HALL_MONUMENT = 0.5;
const MEMORIAL: Partial<Record<Style['id'], number>> = { british: 0.6, french: 0.6, central: 0.4, alpine: 0.4, dutch: 0.3, nordic: 0.3, eastern: 0.3, mediterranean: 0.3 };
/** How far a pocket square is sought from where it is wanted, m, the least distance between two monuments, and from a square, which has its own. */
const MONUMENT_REACH = 50;
const MONUMENT_SPACING = 300;
const SQUARE_CLEAR = 120;

/**
 * The town's own monuments, each on a pocket square of its own (§8.1 of
 * docs/plans/image-auto-placement.md): a fountain or statue at the head of a long straight street
 * that ends in a T, closing the view down it; one in front of a town hall with no square; and a
 * memorial beside a village church, in the styles that have the habit. Squares keep the
 * renderer's own fountain or statue.
 */
function townMonuments(blocks: Block[], c: BuildContext, town: Town, suitable: (ring: number[]) => boolean): void {
  const amount = c.amenity ?? (() => 1);
  const at: [number, number][] = (town.squareMonuments ?? []).map(m => [m.x, m.y]);
  const squares = c.plazas.map(sq => centre(sq[0].pts));
  const room = (x: number, y: number) => {
    const f = amount(x, y);
    return f > 0 && !at.some(([a, b]) => Math.hypot(a - x, b - y) < apart(MONUMENT_SPACING, f)) && !squares.some(([a, b]) => Math.hypot(a - x, b - y) < SQUARE_CLEAR);
  };
  const kindAt = (x: number, y: number) => (c.vary(x, y, 14227) < 0.5 ? 'fountain' : 'statue') as 'fountain' | 'statue';
  // A pocket square is paving, paler than the houses it replaces: less likely where the picture is dark, as far as Likeness lets it count.
  const pale = (x: number, y: number) => {
    const t = toneAt(c.target, c.cam.sx(x, y), c.cam.sy(x, y, 0));
    return t === null ? 1 : Math.max(0, Math.min(1, 1 + 2 * (c.fit?.weight(x, y) ?? c.set.likeness) * (t - 0.5)));
  };
  const put = (x: number, y: number, kind: 'fountain' | 'statue', streets?: Way[], size: 'pocketSquare' | 'memorial' = 'pocketSquare') => {
    const site = pinnedSite({ x, y }, size, c, { streets: streets ?? town.ways, suitable: ring => printableSite(c.cam, ring, 7) && suitable(ring) }, MONUMENT_REACH);
    if (!site) return false;
    reserveSite(site, site.clear, c, town);
    const [mx, my] = centre(site.ring);
    const shape = [{ pts: site.ring, seam: new Uint8Array(site.ring.length / 2) }];
    const plaza = town.plazas.push(shape) - 1;
    if (town.plazas !== c.plazas) c.plazas.push(shape);
    (town.squareMonuments ??= []).push({ kind, plaza, x: mx, y: my });
    at.push([mx, my]);
    return true;
  };

  // The head of a long straight street that ends in a T, across the street it meets.
  const g = c.graph;
  if (g) {
    const arms = new Map<number, GraphEdge[]>();
    for (const e of g.edges) for (const v of [e.a, e.b]) arms.set(v, [...(arms.get(v) ?? []), e]);
    /** Which way an edge leaves a node, from its first stretch of 20 m or so. */
    const away = (e: GraphEdge, v: number): [number, number] => {
      const p = e.pts, n = p.length;
      const [x0, y0] = e.a === v ? [p[0], p[1]] : [p[n - 2], p[n - 1]];
      let k = e.a === v ? 2 : n - 4;
      while (k > 0 && k < n - 2 && Math.hypot(p[k] - x0, p[k + 1] - y0) < 20) k += e.a === v ? 2 : -2;
      const dx = p[k] - x0, dy = p[k + 1] - y0, len = Math.hypot(dx, dy) || 1;
      return [dx / len, dy / len];
    };
    /** How far a street runs straight on from node `v` along edge `e`, through crossroads where it carries straight on, m. */
    const run = (e: GraphEdge, v: number) => {
      const [dx, dy] = away(e, v);
      let length = 0, at = v, edge: GraphEdge | undefined = e;
      for (let steps = 0; edge && steps < 40; steps++) {
        length += pathLength(edge.pts);
        at = edge.a === at ? edge.b : edge.a;
        const from: GraphEdge = edge;
        edge = (arms.get(at) ?? []).find(o => o !== from && !o.ring && (([ux, uy]) => ux * dx + uy * dy > STRAIGHT_ON)(away(o, at)));
      }
      const chord = Math.hypot(g.nodes[2 * at] - g.nodes[2 * v], g.nodes[2 * at + 1] - g.nodes[2 * v + 1]);
      return chord >= 0.97 * length ? length : 0;
    };
    const views: { x: number; y: number; v: number; streets: Way[] }[] = [];
    for (const [v, list] of arms) {
      if (list.length !== 3) continue;
      // The stem of a T: the arm square to the other two, which run straight across its end.
      for (const e of list) {
        const others = list.filter(o => o !== e);
        const [a1, a2] = others.map(o => away(o, v));
        const d = away(e, v);
        if (e.ring || a1[0] * a2[0] + a1[1] * a2[1] > -0.85 || Math.abs(d[0] * a1[0] + d[1] * a1[1]) > 0.5) continue;
        const length = run(e, v);
        if (length < VIEW_STREET) continue;
        const x = g.nodes[2 * v] - d[0] * VIEW_BEYOND, y = g.nodes[2 * v + 1] - d[1] * VIEW_BEYOND;
        const label = labelAt(c.z, x, y);
        if (!label || !BUILT.has(label) || label === 'works' || c.cam.panelAtGround(x, y) < 0) continue;
        views.push({ x, y, v: length / VIEW_STREET, streets: others.map(o => ({ pts: o.pts, kind: 'road', cls: o.cls, width: ROAD_WIDTH[o.cls] ?? ROAD_WIDTH.minor })) });
      }
    }
    choose(views, ({ x, y, v }) => (room(x, y) && !leftOut(c.vary(x, y, 14225), VIEW_SHARE * amount(x, y) * pale(x, y)) ? v : -1),
      ({ x, y, streets }) => put(x, y, kindAt(x, y), streets), 0);
  }

  // In front of a town hall with no square, and a memorial beside a village church.
  const h = c.homes;
  const memorial = MEMORIAL[c.style.id] ?? 0;
  const anchors: [number, number, 'townhall' | 'church'][] = [];
  for (const b of blocks) for (const l of b.lots) if (l.use === 'townhall' || l.use === 'church') anchors.push([...centre(lotRing(l)), l.use]);
  for (const p of town.pois) if (p.cls === 'town_hall') anchors.push([p.x, p.y, 'townhall']);
  for (const t of town.tagged) if (t.from === 'image' && (t.building === 'church' || t.building === 'mosque' || t.building === 'temple')) anchors.push([t.x, t.y, 'church']);
  for (const [x, y, use] of anchors) {
    if (!room(x, y) || squares.some(([a, b]) => Math.hypot(a - x, b - y) < 60) || c.cam.panelAtGround(x, y) < 0) continue;
    const village = !!h && (settlementNear(h, x, y, 100)?.rank ?? 0) <= 1;
    const share = use === 'townhall' ? HALL_MONUMENT : village ? memorial : 0;
    if (leftOut(c.vary(x, y, 14226), Math.min(1, share * amount(x, y) * pale(x, y)))) continue;
    put(x, y, use === 'church' ? 'statue' : kindAt(x, y), undefined, use === 'church' ? 'memorial' : 'pocketSquare');
  }
}

/** A pitch in a park beside a school, square to it either way round, clear of the park's paths and edges, as near the school as it fits; null if none does. */
function pitchBy(school: number[], u: [number, number], c: BuildContext): number[] | null {
  const [sx, sy] = centre(school);
  let best: number[] | null = null;
  let bestD = Infinity;
  const v: [number, number] = [-u[1], u[0]];
  const fits = (q: number[], park: Shape) => {
    if (!c.ground.clearOfPinnedSites(q)) return false;
    const ring = park[0].pts;
    for (let k = 0; k < 8; k += 2) if (!pointInRing(q[k], q[k + 1], ring) || toRing(q[k], q[k + 1], ring) < 2) return false;
    for (const hole of park.slice(1)) if (pointInRing(hole.pts[0], hole.pts[1], q) || [0, 2, 4, 6].some((k) => pointInRing(q[k], q[k + 1], hole.pts))) return false;
    for (const w of c.paths) {
      const p = w.pts;
      for (let k = 0; k < p.length; k += 2) if (pointInRing(p[k], p[k + 1], q) || toRing(p[k], p[k + 1], q) < 2) return false;
      // Long path segments can cross without a point inside: test their middles too.
      for (let k = 2; k < p.length; k += 2) {
        const mx = (p[k] + p[k - 2]) / 2;
        const my = (p[k + 1] + p[k - 1]) / 2;
        if (pointInRing(mx, my, q)) return false;
      }
    }
    return true;
  };
  for (const park of c.parks) {
    const ring = park[0].pts;
    if (ringArea(ring) < 10000 || toRing(sx, sy, ring) > 60) continue;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let k = 0; k < ring.length; k += 2) [x0, y0, x1, y1] = [Math.min(x0, ring[k]), Math.min(y0, ring[k + 1]), Math.max(x1, ring[k]), Math.max(y1, ring[k + 1])];
    for (let y = y0; y <= y1; y += 6)
      for (let x = x0; x <= x1; x += 6) {
        const d = Math.hypot(x - sx, y - sy);
        if (d >= bestD || d > 160 || !pointInRing(x, y, ring)) continue;
        for (const [a, b] of [[50, 32], [32, 50], [36, 22], [22, 36]]) {
          const q = rect([x - u[0] * (a / 2) - v[0] * (b / 2), y - u[1] * (a / 2) - v[1] * (b / 2)], u, v, a, b);
          if (fits(q, park)) {
            best = q;
            bestD = d;
            break;
          }
        }
      }
  }
  return best;
}

/**
 * How each built zone stands along streets the blocks don't reach, at its sparsest level and its
 * densest: plot width along the street, building width (0 for the whole plot, so neighbours
 * share their walls), depth and set-back, m, and the OSM building type it is said to be.
 */
type Frontage = { lot: [number, number]; width: [number, number]; depth: [number, number]; back: [number, number]; building: string };
const FRONTAGE: Partial<Record<Label, Frontage>> = {
  suburb: { lot: [28, 18], width: [9, 12], depth: [8, 11], back: [7, 4], building: 'house' },
  rows: { lot: [7.5, 6], width: [0, 0], depth: [9, 12], back: [2.5, 1], building: 'terrace' },
  old: { lot: [9, 6], width: [0, 0], depth: [12, 16], back: [0.5, 0], building: 'terrace' },
  blocks: { lot: [36, 24], width: [0, 0], depth: [13, 16], back: [2, 0], building: 'apartments' },
  towers: { lot: [95, 70], width: [18, 24], depth: [18, 24], back: [20, 14], building: 'apartments' },
  works: { lot: [75, 55], width: [40, 55], depth: [28, 45], back: [12, 8], building: 'industrial' },
};
/** Smaller industrial premises, with a loading yard in front and space beside the hall. */
const WORKSHOP: Frontage = { lot: [34, 30], width: [21, 24], depth: [13, 18], back: [6, 5], building: 'industrial' };
const MIN_WORKSHOP_FRONT = 20;

/**
 * Buildings set along both sides of every street, the busiest first, where the blocks left the
 * ground free: up dead ends, along the town's outer edge, and in blocks too awkward to inset.
 * The occupancy raster keeps them off roads, lots and each other; houses in a row share walls.
 */
function frontages(c: BuildContext, out: Built, add: (p: Plan) => boolean, options?: FrontageOptions, plots?: (DensityPlot | undefined)[]): void {
  const { z, style, occ, vary } = c;
  const seeds = seedPins(c);
  const zoneAt = (x: number, y: number) => {
    const i = Math.floor((x - z.x0) / z.cell);
    const j = Math.floor((y - z.y0) / z.cell);
    return i < 0 || j < 0 || i >= z.W || j >= z.H ? -1 : j * z.W + i;
  };
  /** Whether a plot is free, and on land of `label` at its middle and near each corner. */
  const free = (q: number[], label: number, resizing = false) => {
    const [cx, cy] = centre(q);
    for (let k = -2; k < q.length; k += 2) {
      const [x, y] = k < 0 ? [cx, cy] : [q[k] + (cx - q[k]) * 0.15, q[k + 1] + (cy - q[k + 1]) * 0.15];
      const zc = zoneAt(x, y);
      if (zc < 0 || z.label[zc] !== label) return false;
    }
    // Once the original sites are reserved, their exact rings guard against neighbours.
    return resizing ? occ.allows(q, SHARED) : occ.free(q, SHARED);
  };
  const [bx0, by0, bx1, by1] = c.box;
  const inBox = (x: number, y: number, pad: number) => x >= bx0 - pad && x <= bx1 + pad && y >= by0 - pad && y <= by1 + pad;
  const RANKS: Record<string, number> = { primary: 4, secondary: 3, tertiary: 2, minor: 1 };
  const ways = c.ways;
  const order = ways.map((_, i) => i).sort((a, b) => (RANKS[ways[b].cls] ?? 0) - (RANKS[ways[a].cls] ?? 0) || a - b);
  const workshops: { ring: number[]; zone: number; parent: number }[] = [];
  const wings: { lot: Pick<Lot, 'o' | 'i' | 'depth'>; plan: number[]; depth: number; parent: number; laid: number; zone: number; record?: FrontageLot }[] = [];
  let index = 0;
  const industrialWays = new Set<number>();
  for (const wi of order) along(wi, false);
  // Full-size halls and the other streets take their ground first. The smaller premises use the gaps.
  for (const wi of industrialWays) along(wi, true);

  function along(wi: number, compact: boolean): void {
    const w = ways[wi];
    if (w.bridge) return;
    const p = w.pts;
    // Distance along the street at each point, and the point at any distance.
    const cum = [0];
    for (let i = 2; i < p.length; i += 2) cum.push(cum[cum.length - 1] + Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]));
    const total = cum[cum.length - 1];
    let seg = 0;
    const pointAt = (d: number): [number, number] => {
      while (seg > 0 && cum[seg] > d) seg--;
      while (seg < cum.length - 2 && cum[seg + 1] < d) seg++;
      const t = (d - cum[seg]) / (cum[seg + 1] - cum[seg] || 1);
      return [p[seg * 2] + (p[seg * 2 + 2] - p[seg * 2]) * t, p[seg * 2 + 1] + (p[seg * 2 + 3] - p[seg * 2 + 1]) * t];
    };
    for (const sideSign of [1, -1]) {
      // A row keeps one depth and building line along a street side, and often one learnt plan.
      const rowHash = vary(p[0], p[1], sideSign > 0 ? 14020 : 14021);
      const runPlan = vary(p[0], p[1], sideSign > 0 ? 14945 : 14946);
      const runPick = vary(p[0], p[1], sideSign > 0 ? 14947 : 14948);
      let s = 4;
      while (s < total - 4 && out.buildings.length < MAX_BUILDINGS) {
        const plot = index++;
        // The street's way here: along the chord a few metres either side.
        const [fx, fy] = pointAt(s);
        const [gx, gy] = pointAt(Math.min(total, s + 6));
        const len = Math.hypot(gx - fx, gy - fy) || 1;
        const ux = (gx - fx) / len;
        const uy = (gy - fy) / len;
        const probe = zoneAt(fx - uy * sideSign * (w.width / 2 + pavementOf(w.cls) + 6), fy + ux * sideSign * (w.width / 2 + pavementOf(w.cls) + 6));
        const label = probe < 0 ? undefined : LABELS[z.label[probe]];
        if (label === 'works' && !compact) industrialWays.add(wi);
        const f = compact ? (label === 'works' ? WORKSHOP : undefined) : label && FRONTAGE[label];
        if (!f || !label) {
          s += 6;
          continue;
        }
        // The plot's frontage stays fixed when tuning changes its building's depth, height or roof.
        const home = z.level[probe];
        const tuned = options?.tuned?.get(plot);
        const level = tuned?.level ?? home;
        const at = (r: [number, number]) => r[0] + (r[1] - r[0]) * level;
        const row = f.width[1] === 0;
        const span = f.lot[0] + (f.lot[1] - f.lot[0]) * home;
        const lot = compact ? Math.min(span, total - 4 - s) : row ? Math.max(span, ROW_LOT_MM / c.mmPerMetre) : span;
        if (compact && lot < MIN_WORKSHOP_FRONT) break;
        if (s + lot > total - 4) break;
        const [ax, ay] = pointAt(s);
        const [bx, by] = pointAt(s + lot);
        const chord = Math.hypot(bx - ax, by - ay);
        // Where the street bends sharply under a plot, there is no room for one.
        if (chord < lot * 0.9) {
          s += lot;
          continue;
        }
        const cx0 = (bx - ax) / chord;
        const cy0 = (by - ay) / chord;
        const nx = -cy0 * sideSign;
        const ny = cx0 * sideSign;
        const mx = (ax + bx) / 2;
        const my = (ay + by) / 2;
        // A seed pin on the plot, between the street and the back of its deepest building, rolls it anew.
        const reach = w.width / 2 + pavementOf(w.cls) + 1.3 * Math.max(...f.back) + Math.max(...f.depth) + 2;
        const pin = seeds.length ? seedOn(seeds, (x, y) => {
          const t = (x - ax) * cx0 + (y - ay) * cy0, o = (x - ax) * nx + (y - ay) * ny;
          return t >= 0 && t <= chord && o >= 0 && o <= reach;
        }) : undefined;
        const pv = varyOn(c, pin);
        const r = (salt: number) => pv(mx, my, salt);
        const depth = at(f.depth) + (row ? 2 * rowHash : 2 * r(14023));
        const back = w.width / 2 + pavementOf(w.cls) + at(f.back) * (row ? 1 : 0.7 + 0.6 * r(14024));
        let q: number[];
        if (row) {
          // Rows are cut square to the street at each end, so on a bend neighbours share the cut
          // line and fan apart rather than overlap.
          const normal = (d: number): [number, number] => {
            const [p0x, p0y] = pointAt(Math.max(0, d - 3));
            const [p1x, p1y] = pointAt(Math.min(total, d + 3));
            const l = Math.hypot(p1x - p0x, p1y - p0y) || 1;
            return [(-(p1y - p0y) / l) * sideSign, ((p1x - p0x) / l) * sideSign];
          };
          const [n0x, n0y] = normal(s);
          const [n1x, n1y] = normal(s + lot);
          q = [ax + n0x * back, ay + n0y * back, bx + n1x * back, by + n1y * back, bx + n1x * (back + depth), by + n1y * (back + depth), ax + n0x * (back + depth), ay + n0y * (back + depth)];
        } else {
          const width = Math.min(chord - (compact ? 5 : 2), at(f.width) + 2 * (r(14022) - 0.5));
          const s0 = (chord - width) / 2;
          const fr = [ax + cx0 * s0 + nx * back, ay + cy0 * s0 + ny * back, ax + cx0 * (s0 + width) + nx * back, ay + cy0 * (s0 + width) + ny * back];
          q = [...fr, fr[2] + nx * depth, fr[3] + ny * depth, fr[0] + nx * depth, fr[1] + ny * depth];
        }
        // Corners counter-clockwise, still starting on the street side.
        if (ringArea(q) < 0) q = [q[2], q[3], q[0], q[1], q[6], q[7], q[4], q[5]];
        const [qx, qy] = [(q[0] + q[4]) / 2, (q[1] + q[5]) / 2];
        if (inBox(qx, qy, MARGIN) && free(q, z.label[probe]) && (!compact || industrialGround(q, z))) {
          const [lo, hi] = STOREYS[label] ?? [1, 2];
          const st = Math.max(lo, Math.min(hi, Math.round(lo + (hi - lo) * level + (r(14025) - 0.5) * 0.9)));
          const warm = tuned?.warmth ?? z.warmth[probe];
          const roof = label === 'works' ? (r(14026) < warm ? 'sawtooth' : 'flat') : label === 'towers' || r(14027) >= warm ? 'flat' : undefined;
          const h = label === 'works' ? 6 + 2.5 * st : st * style.floor + (roof ? 0 : allowance(depth, style));
          const building = label === 'old' && st > 3 ? 'apartments' : label === 'works' && r(14028) < 0.4 ? 'warehouse' : f.building;
          if (!row) q = shapedPlan(q, label, roof, r, c.mmPerMetre);
          if (c.guides && (row || label === 'suburb')) {
            const fits = (p: number[]) => free(p, z.label[probe]) && c.ground.clear(p) && !c.laid.clash(p);
            q = row ? c.guides.row(q, fits) : c.guides.detached(q, fits);
          }
          // A plan learnt from real terraces, laid on the plot as on a block's lot once every street front is laid.
          let wing: { lot: Pick<Lot, 'o' | 'i' | 'depth'>; plan: number[]; depth: number } | undefined;
          if (row && q.length === 8 && !c.guides) {
            const run = runPlan < (UNIFORM[label] ?? 0);
            const plan = learntPlan(label, chord, depth, c.mmPerMetre, true, run ? runPick : r(14943), run ? (plot % 2 ? 0.25 : 0.75) : r(14944));
            if (plan) {
              const nx0 = (q[6] - q[0]) / depth, ny0 = (q[7] - q[1]) / depth;
              const nx1 = (q[4] - q[2]) / depth, ny1 = (q[5] - q[3]) / depth;
              wing = { lot: { o: q.slice(0, 4), i: [q[0] + nx0 * plan.depth, q[1] + ny0 * plan.depth, q[2] + nx1 * plan.depth, q[3] + ny1 * plan.depth], depth: plan.depth }, plan: plan.ring, depth: plan.depth };
            }
          }
          const pool = label === 'suburb' && r(14730) < 0.16 ? poolBehind(q, r) : undefined;
          if (add({ ring: q, h, building, roof, tower: label === 'towers', pool: pool && free(pool, z.label[probe]) ? pool : undefined })) {
            seeded(out, pin);
            if (RESIDENTIAL.has(building)) {
              const street = pointAt(s + lot / 2);
              const verge = w.width / 2 + pavementOf(w.cls);
              const tag = out.tagged[out.tagged.length - 1];
              tag.homeStreetPoint = street;
              const length = cum[seg + 1] - cum[seg];
              const dx = p[seg * 2 + 2] - p[seg * 2], dy = p[seg * 2 + 3] - p[seg * 2 + 1];
              tag.homeFront = [street[0] + (length ? -sideSign * dy / length : nx) * verge, street[1] + (length ? sideSign * dx / length : ny) * verge];
            }
            occ.take(q, SHARED);
            if ((label === 'rows' || label === 'suburb') && r(14711) < 0.08) {
              // A detached workshop across a back yard. Reserve all street fronts before trying it.
              const w = Math.min(5.5, chord - 2);
              const d = back + depth + 5;
              const F: [number, number] = [mx - cx0 * w * sideSign / 2 + nx * d, my - cy0 * w * sideSign / 2 + ny * d];
              workshops.push({ ring: rect(F, [cx0 * sideSign, cy0 * sideSign], [nx, ny], w, 4), zone: z.label[probe], parent: out.buildings.length - 1 });
            }
            const record = options?.record && { ring: q, label, level, warmth: roof === 'flat' ? 0 : 1, way: wi, side: sideSign, index: plot };
            if (wing) wings.push({ ...wing, parent: out.buildings.length - 1, laid: c.laid.count - 1, zone: z.label[probe], record });
            if (c.density && plots) {
              const fits = (p: number[]) => free(p, z.label[probe], true) && (!compact || industrialGround(p, z));
              plots[out.buildings.length - 1] = { empty: vacant(c.density.change(qx, qy), qx, qy, vary), row, fits, record };
            } else if (record) options?.record?.push(record);
          }
        }
        s += lot;
      }
    }
  }
  // Rear wings reach into yards only once every street front is laid, so no row loses a house to the wings of the row behind it.
  for (const { lot, plan, depth, parent, laid, zone, record } of wings) {
    const ring = onLot(lot, plan, 0, depth);
    if (!simpleFootprint(ring) || !free(ring, zone, true) || !c.ground.clear(ring) || c.laid.clash(ring, laid, laid)) continue;
    const b = out.buildings[parent];
    const tag = out.tagged[parent];
    b.shape[0] = { pts: ring, seam: new Uint8Array(ring.length / 2) };
    [tag.x, tag.y] = centre(ring);
    if (inBox(tag.x, tag.y, 0)) delete b.context;
    else b.context = true;
    c.laid.add(ring);
    occ.take(ring, SHARED);
    if (record) record.ring = ring;
    const plot = plots?.[parent];
    if (plot) plot.deepen = (more) => onLot(lot, plan, 0, depth * (1 + more));
  }
  for (const { ring, zone, parent } of workshops) {
    if (!free(ring, zone) || !add({ ring, h: 3, building: 'shed', roof: style.id === 'arid' ? 'flat' : 'skillion' })) continue;
    occ.take(ring, SHARED);
    const plot = plots?.[parent];
    if (plots && plot) plots[out.buildings.length - 1] = { ...plot, record: undefined };
  }
}
