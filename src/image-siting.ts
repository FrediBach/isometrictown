/**
 * The siting planner for image mode (docs/plans/image-auto-placement.md): who lives where, the
 * settlements they make, how far each thing's sites reach, and a greedy choice of sites that
 * serves the most homes. It draws nothing and places nothing itself: each kind is put up by the
 * same placer its pin uses, at the point the planner chooses.
 */
import { BUILT, LABELS, type Label } from './image-tone';
import { chamferDistance, type Zones } from './image-zones';
import { TOWN_SITE_KINDS, type PinKindId, type TownSite } from './image-pins';
import { centre } from './image-check';
import type { Building, Town } from './tiles';

/**
 * How much the town provides at an Amenities setting: as set up to 1, then growing to eight times
 * as much at 2, so the top of the slider reaches well past what real towns build.
 */
export const amenityFactor = (a: number) => (a <= 1 ? Math.max(0, a) : 8 ** (Math.min(2, a) - 1));

/** Homes per hectare of each built label, at level 0 and level 1. Hand estimates, until the amenity lab learns them (§3.2). */
const HOMES_PER_HA: Partial<Record<Label, [number, number]>> = { suburb: [10, 30], rows: [35, 70], old: [50, 120], blocks: [90, 200], towers: [120, 300] };
/** Jobs per hectare of works, at level 0 and level 1. */
const JOBS_PER_HA: [number, number] = [20, 60];
/** Side of a cell of the homes grid, m: about a parcel and a street. */
export const HOMES_CELL = 25;
/** Share of a homes cell that must be built land for the cell to count as part of a settlement. */
const BUILT_SHARE = 0.25;
/** Gaps in built land narrower than this, m, don't split a settlement. */
const CLOSE = 100;
/** Fewest homes a settlement of each rank above a hamlet holds: village, small town, town, city. */
const RANK_HOMES = [50, 600, 3000, 15000];
/** Built land of this many hectares or more marks an open settlement as at least a town (blocks, towers) or a small town (old town, rows). */
const FABRIC_HA = 2;

/** The ranks of settlement, smallest first. */
export const RANKS = ['hamlet', 'village', 'small town', 'town', 'city'] as const;
export type Rank = 0 | 1 | 2 | 3 | 4;

/** A settlement: built land in one piece, closed over narrow gaps. */
export type Settlement = {
  id: number;
  /** Homes it holds within the plan. */
  homes: number;
  /** Homes it holds on the ground that shows on the sheet. */
  seen: number;
  /** Jobs in its works within the plan. */
  jobs: number;
  /** Built ground in the plan, ha, by label. */
  fabric: Partial<Record<Label, number>>;
  /** The middle of its homes, m. */
  x: number;
  y: number;
  /** Its core: the largest of the town's cores within it, or else its densest cell. */
  core: [number, number];
  /** Whether it runs off the plan, so that there is more of it than the plan holds. */
  open: boolean;
  rank: Rank;
};

/** Who lives where, on a grid of `HOMES_CELL` over the land plan. */
export type Homes = {
  x0: number;
  y0: number;
  cell: number;
  W: number;
  H: number;
  /** Homes in each cell: an index of dwellings, used the same way on real towns, so its scale cancels out. */
  homes: Float32Array;
  /** Jobs in each cell's works. */
  jobs: Float32Array;
  /** The settlement each cell belongs to, or −1. */
  settlement: Int32Array;
  /** How far each cell lies inside its settlement, m; 0 outside one. */
  edge: Float32Array;
  /** Whether each cell's middle shows on the sheet. */
  view: Uint8Array;
  settlements: Settlement[];
};

/** The rank of a settlement of so many homes, raised for an open one to what its fabric says the rest of it must be. */
export function rankOf(homes: number, open: boolean, fabric: Partial<Record<Label, number>>): Rank {
  let rank = 0;
  while (rank < RANK_HOMES.length && homes >= RANK_HOMES[rank]) rank++;
  if (open) {
    const ha = (...labels: Label[]) => labels.reduce((a, l) => a + (fabric[l] ?? 0), 0);
    const least = ha('blocks', 'towers') >= FABRIC_HA ? 3 : ha('old', 'rows') >= FABRIC_HA ? 2 : homes > 0 ? 1 : 0;
    rank = Math.max(rank, least);
  }
  return rank as Rank;
}

/**
 * Homes and jobs on the land plan, and the settlements they make. `cores` are the town's cores,
 * largest first, m; `shows` says whether a ground point shows on the sheet (everywhere if not given).
 */
export function homesOf(z: Zones, cores: readonly (readonly [number, number])[] = [], shows: (x: number, y: number) => boolean = () => true): Homes {
  const cell = HOMES_CELL;
  const W = Math.max(1, Math.ceil((z.W * z.cell) / cell));
  const H = Math.max(1, Math.ceil((z.H * z.cell) / cell));
  const homes = new Float32Array(W * H);
  const jobs = new Float32Array(W * H);
  const built = new Float32Array(W * H);
  const count = new Float32Array(W * H);
  const byLabel = LABELS.map(() => new Float32Array(W * H));
  const ha = (z.cell * z.cell) / 10000;
  const builtIndex = LABELS.map((l) => BUILT.has(l));
  for (let j = 0; j < z.H; j++) {
    const J = Math.min(H - 1, Math.floor((j * z.cell) / cell));
    for (let i = 0; i < z.W; i++) {
      const I = Math.min(W - 1, Math.floor((i * z.cell) / cell));
      const k = j * z.W + i, c = J * W + I;
      const l = z.label[k];
      count[c]++;
      if (!builtIndex[l]) continue;
      built[c]++;
      byLabel[l][c] += ha;
      const label = LABELS[l];
      const per = HOMES_PER_HA[label];
      const level = z.level[k];
      if (per) homes[c] += ha * (per[0] + (per[1] - per[0]) * level);
      else if (label === 'works') jobs[c] += ha * (JOBS_PER_HA[0] + (JOBS_PER_HA[1] - JOBS_PER_HA[0]) * level);
    }
  }

  // Built cells, closed over narrow gaps: grown by half the gap, then shrunk back.
  const half = CLOSE / 2 / cell;
  const grow = new Float32Array(W * H);
  for (let c = 0; c < grow.length; c++) grow[c] = count[c] && built[c] / count[c] >= BUILT_SHARE ? 0 : Infinity;
  chamferDistance(grow, W, H);
  const shrink = new Float32Array(W * H);
  for (let c = 0; c < shrink.length; c++) shrink[c] = grow[c] <= half ? Infinity : 0;
  chamferDistance(shrink, W, H);
  const closed = new Uint8Array(W * H);
  for (let c = 0; c < closed.length; c++) closed[c] = shrink[c] > half ? 1 : 0;

  // How far inside: the distance to the nearest cell outside, beyond the plan's edge too.
  const edge = new Float32Array(W * H);
  for (let c = 0; c < edge.length; c++) edge[c] = closed[c] ? Infinity : 0;
  chamferDistance(edge, W, H);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const c = j * W + i;
      edge[c] = closed[c] ? Math.min(edge[c], i + 1, j + 1, W - i, H - j) * cell : 0;
    }

  const view = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) view[j * W + i] = shows(z.x0 + (i + 0.5) * cell, z.y0 + (j + 0.5) * cell) ? 1 : 0;

  // Settlements: the closed cells in 8-connected pieces, in scan order.
  const settlement = new Int32Array(W * H).fill(-1);
  const settlements: Settlement[] = [];
  const queue: number[] = [];
  for (let s = 0; s < closed.length; s++) {
    if (!closed[s] || settlement[s] >= 0) continue;
    const id = settlements.length;
    settlement[s] = id;
    queue.length = 0;
    queue.push(s);
    let n = 0, sx = 0, sy = 0, cx = 0, cy = 0, open = false, densest = s;
    const fabric: Partial<Record<Label, number>> = {};
    let total = 0, work = 0, seen = 0;
    for (let q = 0; q < queue.length; q++) {
      const c = queue[q];
      const i = c % W, j = (c - i) / W;
      const x = z.x0 + (i + 0.5) * cell, y = z.y0 + (j + 0.5) * cell;
      if (i === 0 || j === 0 || i === W - 1 || j === H - 1) open = true;
      total += homes[c];
      if (view[c]) seen += homes[c];
      work += jobs[c];
      sx += homes[c] * x;
      sy += homes[c] * y;
      cx += x;
      cy += y;
      n++;
      if (homes[c] > homes[densest]) densest = c;
      for (let l = 0; l < LABELS.length; l++) if (byLabel[l][c]) fabric[LABELS[l]] = (fabric[LABELS[l]] ?? 0) + byLabel[l][c];
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const a = i + di, b = j + dj;
          if (a < 0 || b < 0 || a >= W || b >= H) continue;
          const t = b * W + a;
          if (closed[t] && settlement[t] < 0) {
            settlement[t] = id;
            queue.push(t);
          }
        }
    }
    const x = total > 0 ? sx / total : cx / n, y = total > 0 ? sy / total : cy / n;
    const di = densest % W, dj = (densest - di) / W;
    settlements.push({ id, homes: total, seen, jobs: work, fabric, x, y, core: [z.x0 + (di + 0.5) * cell, z.y0 + (dj + 0.5) * cell], open, rank: rankOf(total, open, fabric) });
  }
  // The largest of the town's cores within each settlement is its core.
  const claimed = new Set<number>();
  for (const [x, y] of cores) {
    const i = Math.floor((x - z.x0) / cell), j = Math.floor((y - z.y0) / cell);
    if (i < 0 || j < 0 || i >= W || j >= H) continue;
    const id = settlement[j * W + i];
    if (id < 0 || claimed.has(id)) continue;
    claimed.add(id);
    settlements[id].core = [x, y];
  }
  return { x0: z.x0, y0: z.y0, cell, W, H, homes, jobs, settlement, edge, view, settlements };
}

/** The cell of the homes grid under a point, or −1 outside it. */
export function homesCell(h: Homes, x: number, y: number): number {
  const i = Math.floor((x - h.x0) / h.cell), j = Math.floor((y - h.y0) / h.cell);
  return i < 0 || j < 0 || i >= h.W || j >= h.H ? -1 : j * h.W + i;
}

/** The settlement a point stands in, or undefined. */
export function settlementAt(h: Homes, x: number, y: number): Settlement | undefined {
  const c = homesCell(h, x, y);
  return c < 0 || h.settlement[c] < 0 ? undefined : h.settlements[h.settlement[c]];
}

/** The settlement a point stands in, or the one whose built land is nearest within `reach`, m. */
export function settlementNear(h: Homes, x: number, y: number, reach: number): Settlement | undefined {
  const own = settlementAt(h, x, y);
  if (own) return own;
  const r = Math.ceil(reach / h.cell);
  const i0 = Math.floor((x - h.x0) / h.cell), j0 = Math.floor((y - h.y0) / h.cell);
  let best = -1, bd = Infinity;
  for (let j = Math.max(0, j0 - r); j <= Math.min(h.H - 1, j0 + r); j++)
    for (let i = Math.max(0, i0 - r); i <= Math.min(h.W - 1, i0 + r); i++) {
      const s = h.settlement[j * h.W + i];
      if (s < 0) continue;
      const d = (i - i0) ** 2 + (j - j0) ** 2;
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
  return best >= 0 && Math.sqrt(bd) * h.cell <= reach ? h.settlements[best] : undefined;
}

/** How far a point lies inside its settlement, m; 0 outside one. */
export const edgeAt = (h: Homes, x: number, y: number) => {
  const c = homesCell(h, x, y);
  return c < 0 ? 0 : h.edge[c];
};

/** Homes assigned at a site, with the furthest credited cell centre in local metres. */
export type Catchment = { site: [number, number]; radius: number | null; capacity: number | null; homes: number; furthestHomeCell: [number, number] | null };

/**
 * Homes not yet served by a site of some kind, to tell how many homes a new site would serve.
 * Sites are added as they are chosen, pins first. A site serves the homes within its reach,
 * nearest first, up to as many as one site of its kind serves, so a dense town needs more sites
 * than a sparse one of the same size.
 */
export class Coverage {
  readonly open: Float32Array;
  /** Running sums of `open`, rebuilt after each site, so a site's catchment is summed in four lookups. */
  private sums: Float64Array | null = null;
  /** Only homes that show count with `seen`, so sites go where they serve what the drawing shows. */
  constructor(private h: Homes, seen = false, private record?: Catchment[]) {
    this.open = Float32Array.from(h.homes, (v, c) => (seen && !h.view[c] ? 0 : v));
  }
  private table(): Float64Array {
    if (this.sums) return this.sums;
    const { W, H } = this.h;
    const t = new Float64Array((W + 1) * (H + 1));
    for (let j = 0; j < H; j++) {
      let row = 0;
      for (let i = 0; i < W; i++) {
        row += this.open[j * W + i];
        t[(j + 1) * (W + 1) + i + 1] = t[j * (W + 1) + i + 1] + row;
      }
    }
    return (this.sums = t);
  }
  /**
   * Homes within about `r` of a point that no site serves yet, up to `most`. The catchment is taken
   * as the square of the same area as the circle, which is near enough for choosing between sites.
   */
  gain(x: number, y: number, r: number, most = Infinity): number {
    const { h } = this;
    const t = this.table();
    const half = (r * Math.sqrt(Math.PI)) / 2;
    const W1 = h.W + 1;
    // The running sums between cell corners, so the square's edges may fall within cells.
    const at = (u: number, v: number) => {
      u = Math.max(0, Math.min(h.W, u));
      v = Math.max(0, Math.min(h.H, v));
      const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
      const i2 = Math.min(i + 1, h.W), j2 = Math.min(j + 1, h.H);
      const top = t[j * W1 + i] + (t[j * W1 + i2] - t[j * W1 + i]) * fu;
      const bottom = t[j2 * W1 + i] + (t[j2 * W1 + i2] - t[j2 * W1 + i]) * fu;
      return top + (bottom - top) * fv;
    };
    const u0 = (x - half - h.x0) / h.cell, u1 = (x + half - h.x0) / h.cell;
    const v0 = (y - half - h.y0) / h.cell, v1 = (y + half - h.y0) / h.cell;
    const sum = at(u1, v1) - at(u1, v0) - at(u0, v1) + at(u0, v0);
    // Below a thousandth of a home is rounding in the running sums.
    return sum < 1e-3 ? 0 : Math.min(most, sum);
  }
  /** Count the homes within `r` of a point as served, nearest first, up to `most`. */
  serve(x: number, y: number, r: number, most = Infinity, credit?: (cell: number, homes: number) => void): void {
    const { h } = this;
    const i0 = Math.floor((x - r - h.x0) / h.cell), i1 = Math.floor((x + r - h.x0) / h.cell);
    const j0 = Math.floor((y - r - h.y0) / h.cell), j1 = Math.floor((y + r - h.y0) / h.cell);
    const cells: [number, number][] = [];
    for (let j = Math.max(0, j0); j <= Math.min(h.H - 1, j1); j++) {
      const dy = h.y0 + (j + 0.5) * h.cell - y;
      for (let i = Math.max(0, i0); i <= Math.min(h.W - 1, i1); i++) {
        const dx = h.x0 + (i + 0.5) * h.cell - x;
        const d = dx * dx + dy * dy;
        if (d <= r * r && this.open[j * h.W + i] > 0) cells.push([d, j * h.W + i]);
      }
    }
    cells.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let left = most, assigned = 0, last = -1;
    for (const [, c] of cells) {
      if (left <= 0) break;
      const take = Math.min(left, this.open[c]);
      this.open[c] -= take;
      left -= take;
      assigned += take;
      credit?.(c, take);
      last = c;
    }
    this.record?.push({ site: [x, y], radius: Number.isFinite(r) ? r : null, capacity: Number.isFinite(most) ? most : null, homes: assigned,
      furthestHomeCell: last < 0 ? null : [h.x0 + (last % h.W + 0.5) * h.cell, h.y0 + (Math.floor(last / h.W) + 0.5) * h.cell] });
    this.sums = null;
  }
  /** The homes of a settlement that no site serves yet. */
  unserved(s: Settlement): number {
    let open = 0;
    for (let c = 0; c < this.open.length; c++) if (this.h.settlement[c] === s.id) open += this.open[c];
    return open;
  }
  /** The share of a settlement's homes served so far. */
  served(s: Settlement): number {
    return s.homes <= 0 ? 1 : 1 - this.unserved(s) / s.homes;
  }
}

/** Allocate homes in reservation order to the schools that actually opened. A failed reservation keeps its place in the diagnostic. */
export function realisedSchoolCatchments(h: Homes, planned: Catchment[], buildings: readonly Building[]): Catchment[] {
  if (!planned.length) return planned;
  const schools = new Set<string>();
  for (const b of buildings) if (b.school) schools.add(centre(b.school.host === 'lot' ? b.school.yard : b.shape[0].pts).join(','));
  if (planned.every(c => schools.has(c.site.join(',')))) return planned;
  const result: Catchment[] = [];
  const cover = new Coverage(h, true, result);
  for (const c of planned) {
    if (schools.has(c.site.join(','))) cover.serve(...c.site, c.radius ?? Infinity, c.capacity ?? Infinity);
    else result.push({ ...c, homes: 0, furthestHomeCell: null });
  }
  return result;
}

/** A site of some kind, with the pin it stands for if any. */
export type Site = { kind: PinKindId; x: number; y: number; pin?: string };

/** Where the town has each kind of thing so far, pins included, to keep new ones apart. */
export class Supply {
  private sites = new Map<string, Site[]>();
  add(site: Site): void {
    const list = this.sites.get(site.kind) ?? [];
    list.push(site);
    this.sites.set(site.kind, list);
  }
  of(kind: PinKindId): readonly Site[] {
    return this.sites.get(kind) ?? [];
  }
  /** Whether a site of a kind stands within `r` of a point. */
  near(kind: PinKindId, x: number, y: number, r: number): boolean {
    return this.of(kind).some((s) => Math.hypot(s.x - x, s.y - y) < r);
  }
}

/**
 * Take candidates greedily by value, best first, recomputing each one's value as it comes up
 * since earlier choices can only lower it (a lazy greedy). `take` puts a candidate up and says
 * whether it stood; the choice stops at `limit` taken or when nothing is worth more than `least`.
 * Ties go to the earlier candidate, so the order the candidates come in decides, never timing.
 */
export function choose<C>(cands: readonly C[], value: (c: C) => number, take: (c: C) => boolean, least = 0, limit = Infinity): number {
  const v = cands.map(value);
  const heap: number[] = [];
  const before = (a: number, b: number) => v[a] > v[b] || (v[a] === v[b] && a < b);
  const up = (k: number) => {
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (!before(heap[k], heap[p])) break;
      [heap[k], heap[p]] = [heap[p], heap[k]];
      k = p;
    }
  };
  const down = (k: number) => {
    for (;;) {
      const l = 2 * k + 1, r = l + 1;
      let m = k;
      if (l < heap.length && before(heap[l], heap[m])) m = l;
      if (r < heap.length && before(heap[r], heap[m])) m = r;
      if (m === k) break;
      [heap[k], heap[m]] = [heap[m], heap[k]];
      k = m;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      down(0);
    }
    return top;
  };
  for (let i = 0; i < cands.length; i++) if (v[i] > least) {
    heap.push(i);
    up(heap.length - 1);
  }
  let taken = 0;
  while (heap.length && taken < limit) {
    const i = pop();
    const now = value(cands[i]);
    if (!(now > least)) continue;
    if (heap.length && now < v[heap[0]]) {
      v[i] = now;
      heap.push(i);
      up(heap.length - 1);
      continue;
    }
    if (take(cands[i])) taken++;
  }
  return taken;
}

/** What the town has of each kind of thing a pin can place, where it stands, as the census reads it. */
export function sitesOf(town: Town): Partial<Record<PinKindId, [number, number][]>> {
  const out: Partial<Record<PinKindId, [number, number][]>> = {};
  const add = (kind: PinKindId, x: number, y: number) => (out[kind] ??= []).push([x, y]);
  const mid = (pts: number[]): [number, number] => {
    let x = 0, y = 0;
    for (let k = 0; k < pts.length; k += 2) {
      x += pts[k];
      y += pts[k + 1];
    }
    return [(2 * x) / pts.length, (2 * y) / pts.length];
  };
  for (let i = 0; i < town.tagged.length; i++) {
    const t = town.tagged[i];
    if (town.buildings[i]?.context) continue;
    if (t.building === 'church' || t.building === 'mosque' || t.building === 'temple') add('worship', t.x, t.y);
    else if (t.building === 'school') add('school', t.x, t.y);
    else if (t.building === 'barn') add('farm', t.x, t.y);
  }
  for (const b of town.buildings) if (b.stack) add('chimney', ...mid(b.shape[0].pts));
  const POIS: Partial<Record<string, PinKindId>> = { town_hall: 'townhall', hospital: 'hospital', fire_station: 'fire', castle: 'castle', shop: 'shop', bus: 'bus', fuel: 'fuel', campsite: 'campsite', harbor: 'harbour' };
  const pitches: [number, number][] = [];
  for (const p of town.pois) {
    const kind = POIS[p.cls];
    if (kind) add(kind, p.x, p.y);
    else if (p.cls === 'railway' && p.sub === 'station') add('station', p.x, p.y);
    else if (p.cls === 'pitch') {
      add(p.sub === 'tennis' || p.sub === 'basketball' ? p.sub : 'football', p.x, p.y);
      pitches.push([p.x, p.y]);
    }
  }
  const AREAS: Partial<Record<string, PinKindId>> = { cemetery: 'cemetery', parking: 'parking', track: 'track', playground: 'playground', swimming_pool: 'pool', quarry: 'quarry' };
  for (const a of town.landuse) {
    const [x, y] = mid(a.shape[0].pts);
    const kind = AREAS[a.cls];
    if (kind) add(kind, x, y);
    // A school's pitch carries no point of its own.
    else if (a.cls === 'pitch' && !pitches.some(([px, py]) => Math.hypot(px - x, py - y) < 30)) add('football', x, y);
  }
  for (const m of town.squareMonuments ?? []) add(m.kind, m.x, m.y);
  for (const a of town.airports) add('airfield', a.x, a.y);
  for (const f of town.ferries) add('ferry', f[0], f[1]);
  if (town.controls) {
    const s = town.controls.signals;
    for (let k = 0; k < s.length; k += 2) add('signals', s[k], s[k + 1]);
    for (const c of town.controls.crossings) add('crossing', c.x, c.y);
  }
  return out;
}

/**
 * The town's own sites that show on the picture, for the pin panel and its markers (§10 of
 * docs/plans/image-auto-placement.md): each listed kind's sites that the drawing shows at its
 * scale (`drawn`), less those a pin of the same kind made, as fractions of the picture through
 * `toPicture` (null where a point lies off it).
 */
export function townSites(town: Town, pins: readonly { kind: PinKindId; x: number; y: number }[], reach: number, toPicture: (x: number, y: number) => [number, number] | null, drawn: (kind: PinKindId) => boolean = () => true): TownSite[] {
  const all = sitesOf(town);
  const out: TownSite[] = [];
  for (const kind of TOWN_SITE_KINDS) {
    if (!drawn(kind)) continue;
    const mine = pins.filter(p => p.kind === kind);
    const list: TownSite[] = [];
    for (const [x, y] of all[kind] ?? []) {
      if (mine.some(p => Math.hypot(p.x - x, p.y - y) < reach)) continue;
      const at = toPicture(x, y);
      if (at) list.push({ kind, x: at[0], y: at[1] });
    }
    // Top to bottom, then left to right, so the numbers read down the picture.
    list.sort((a, b) => a.y - b.y || a.x - b.x);
    out.push(...list);
  }
  return out;
}
