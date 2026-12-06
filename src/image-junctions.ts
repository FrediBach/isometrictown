/**
 * Junctions in image mode: which are roundabouts, which have traffic signals, and where people
 * cross, as real towns do it (`image-junction-data.ts`, learnt by `npm run junctions`). A
 * roundabout is built into the street graph as a ring of short edges round an island; signals and
 * crossings go to `Town.controls` for the renderer to draw.
 */
import { JUNCTIONS, type JunctionStyle } from './image-junction-data';
import type { Graph, GraphEdge } from './image-streets';
import { centre } from './image-check';
import { ROAD_WIDTH, type Building, type Controls, type SchoolApproach, type Way } from './tiles';
import type { Label } from './image-tone';
import type { PlacedPin } from './image-pins';

/** A roundabout laid into the street graph: its middle, centre-line radius, class and ring, closed. */
export type Roundabout = { x: number; y: number; r: number; cls: string; pts: number[] };
/** Street classes from quietest to busiest, as the learnt tables index them. */
const RANKS = ['minor', 'tertiary', 'secondary', 'primary'];
const rankOf = (cls: string) => Math.max(0, RANKS.indexOf(cls === 'service' ? 'minor' : cls));
/** A roundabout's island keeps at least this much beyond the carriageway, m. */
const ISLAND = 4;
/** Arms meet the ring at least this far apart along it, m, and at least this square to it, degrees: square enough that the ring's chords still meet them at more than the streets' 35°. */
const ARM_GAP = 9;
const ARM_ANGLE = 60;
/** Crossings stand at least this far in from the junction they serve, and 2.5 m beyond the kerb of the widest street there, m; those between junctions this far from any other. */
const IN_FROM = 6;
const APART = 45;
/** Minimum distance between crossings on neighbouring approaches to a junction, m. */
const ARM_CROSSING_GAP = 8;

const reverse = (p: number[]) => {
  const out: number[] = [];
  for (let i = p.length - 2; i >= 0; i -= 2) out.push(p[i], p[i + 1]);
  return out;
};
const lengthOf = (p: number[]) => {
  let l = 0;
  for (let i = 2; i < p.length; i += 2) l += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return l;
};

/** The learnt habits of a regional style, or the pooled ones where the corpus says too little about it. */
function habits(style: string): JunctionStyle {
  return JUNCTIONS.styles[style] ?? JUNCTIONS.styles.all;
}
/** The learnt table's zone, from a zone label. */
const zoneOf = (label: Label | undefined): string => (label && label in JUNCTIONS.styles.all.signals ? label : 'other');

/** How much More roundabouts multiplies a junction's odds of being one at 100% (squared at 200%), and the least chance it starts from: real towns never make some kinds of junction roundabouts. */
const MORE_ROUNDABOUTS = 100;
const MORE_FLOOR = 0.002;

/**
 * How a junction is controlled, from the classes of its arms, the zone round it and the regional
 * style: the chance of each from the learnt tables, and `pick` (a hash in [0, 1)) choosing.
 * `more` (0 to 2) raises the odds of a roundabout above the learnt ones, 100 times at 1 and 10,000
 * times at 2, so the
 * junctions real towns most often make roundabouts stay the likeliest. It starts from a chance of
 * at least 0.2%, so quiet junctions that real towns never make roundabouts can become one too.
 * `odds` multiplies the odds of a roundabout further, where the junction's place asks for one
 * (`roundaboutOdds()`).
 */
export function controlOf(arms: string[], label: Label | undefined, style: string, pick: number, more = 0, odds = 1): 'roundabout' | 'signals' | 'none' {
  const h = habits(style);
  const r = arms.map(rankOf).sort((a, b) => b - a);
  const key = `${r[0]}${r[1]}${Math.min(arms.length, 4)}`;
  const zone = zoneOf(label);
  const learnt = h.roundabout[zone]?.[key] ?? h.roundabout.other?.[key] ?? 0;
  const boost = Math.max(0, Math.min(2, more));
  const f = MORE_ROUNDABOUTS ** boost * Math.max(0, odds);
  const base = boost > 0 ? Math.max(learnt, MORE_FLOOR) : learnt;
  const round = base >= 1 ? 1 : (base * f) / (1 - base + base * f);
  const lit = (h.signals[zone]?.[key] ?? h.signals.other?.[key] ?? 0) * (1 - round);
  return pick < round ? 'roundabout' : pick < round + lit ? 'signals' : 'none';
}

/** How much likelier a roundabout is where a main road comes into a settlement, and at a junction of five or more arms; and at most, where the picture plainly shows one at full Likeness. Hand estimates (§7.5 of docs/plans/image-auto-placement.md). */
const ENTRY_ODDS = 3;
const MANY_ARMS_ODDS = 3;
const CUE_ODDS = 9;

/**
 * How much a junction's place multiplies its odds of being a roundabout: where a main road comes
 * into a settlement (`entry`), where five or more streets meet, and by up to `1 + 9 · Likeness ·
 * cue` where the picture shows a pale disc or ring there (`discCue()`).
 */
export function roundaboutOdds(arms: readonly string[], entry: boolean, likeness: number, cue: number): number {
  return (entry ? ENTRY_ODDS : 1) * (arms.length >= 5 ? MANY_ARMS_ODDS : 1) * (1 + CUE_ODDS * Math.max(0, Math.min(1, likeness)) * cue);
}

/** A roundabout's centre-line radius for its busiest arm, m: the learnt spread of real ones, `pick` choosing. */
export function radiusOf(cls: string, width: number, style: string, pick: number): number {
  const [lo, hi] = habits(style).radius[rankOf(cls)];
  return Math.max(width / 2 + ISLAND, lo + (hi - lo) * pick);
}

/**
 * Lay a roundabout of radius `r` in place of junction `v`: each arm cut where it meets the ring,
 * the ring added as one edge per stretch between arms. Null, leaving the graph as it was, where
 * an arm is too short, two arms meet the ring too close together or too obliquely, another
 * junction stands too near, or the ring would cross water.
 */
export function makeRoundabout(g: Graph, v: number, r: number, cls: string, water: (x: number, y: number) => boolean): Roundabout | null {
  const [x, y] = [g.nodes[v * 2], g.nodes[v * 2 + 1]];
  const arms = g.edges.filter((e) => (e.a === v) !== (e.b === v));
  if (arms.length < 3 || g.edges.some((e) => e.a === v && e.b === v)) return null;
  for (let k = 0; k < 24; k++) {
    const t = (k / 24) * 2 * Math.PI;
    if (water(x + (r + 6) * Math.cos(t), y + (r + 6) * Math.sin(t))) return null;
  }
  for (let u = 0; u < g.nodes.length / 2; u++) if (u !== v && Math.hypot(g.nodes[u * 2] - x, g.nodes[u * 2 + 1] - y) < r + 12) return null;
  type Cut = { e: GraphEdge; from: boolean; at: [number, number]; rest: number[]; t: number };
  const cuts: Cut[] = [];
  for (const e of arms) {
    const from = e.a === v;
    const p = from ? e.pts : reverse(e.pts);
    let at: [number, number] | null = null;
    let k = 2;
    for (; k < p.length; k += 2) {
      const [ax, ay, bx, by] = [p[k - 2], p[k - 1], p[k], p[k + 1]];
      if (Math.hypot(bx - x, by - y) < r) continue;
      // Where the segment leaves the circle.
      const dx = bx - ax;
      const dy = by - ay;
      const fx = ax - x;
      const fy = ay - y;
      const A = dx * dx + dy * dy;
      const B = 2 * (fx * dx + fy * dy);
      const C = fx * fx + fy * fy - r * r;
      const s = (-B + Math.sqrt(Math.max(0, B * B - 4 * A * C))) / (2 * A || 1);
      at = [ax + dx * s, ay + dy * s];
      break;
    }
    if (!at) return null;
    const rest = [at[0], at[1], ...p.slice(k)];
    // Long enough that the streets' rules still hold (§10.5): dead ends 25 m long, junctions 20 m apart, edges 10 m.
    const far = from ? e.b : e.a;
    const farDeg = g.edges.reduce((n, f) => n + (f.a === far ? 1 : 0) + (f.b === far ? 1 : 0), 0);
    if (lengthOf(rest) < (farDeg === 1 ? 25 : farDeg >= 3 ? 20 : 10)) return null;
    // The arm must leave the ring roughly square, not graze it.
    let q = 2;
    while (q + 2 < rest.length && Math.hypot(rest[q] - rest[0], rest[q + 1] - rest[1]) < 8) q += 2;
    const ox = rest[q] - at[0];
    const oy = rest[q + 1] - at[1];
    const radial = ((at[0] - x) * ox + (at[1] - y) * oy) / (r * (Math.hypot(ox, oy) || 1));
    if (radial < Math.cos(((90 - ARM_ANGLE) * Math.PI) / 180)) return null;
    cuts.push({ e, from, at, rest, t: Math.atan2(at[1] - y, at[0] - x) });
  }
  cuts.sort((a, b) => a.t - b.t);
  for (let i = 0; i < cuts.length; i++) {
    const gap = (cuts[(i + 1) % cuts.length].t - cuts[i].t + 2 * Math.PI) % (2 * Math.PI) || 2 * Math.PI;
    if (gap * r < ARM_GAP) return null;
  }
  // Cut the arms, then run the ring counter-clockwise from arm to arm.
  const ids = cuts.map((c) => {
    const id = g.nodes.length / 2;
    g.nodes.push(c.at[0], c.at[1]);
    if (c.from) {
      c.e.a = id;
      c.e.pts = c.rest;
    } else {
      c.e.b = id;
      c.e.pts = reverse(c.rest);
    }
    return id;
  });
  const ring: number[] = [];
  for (let i = 0; i < cuts.length; i++) {
    const j = (i + 1) % cuts.length;
    const t0 = cuts[i].t;
    const span = (cuts[j].t - t0 + 2 * Math.PI) % (2 * Math.PI) || 2 * Math.PI;
    const n = Math.max(2, Math.ceil((span * r) / 4));
    const pts = [...cuts[i].at];
    for (let s = 1; s < n; s++) pts.push(x + r * Math.cos(t0 + (span * s) / n), y + r * Math.sin(t0 + (span * s) / n));
    pts.push(...cuts[j].at);
    g.edges.push({ a: ids[i], b: ids[j], pts, cls, main: false, ring: true });
    ring.push(...pts.slice(0, -2));
  }
  ring.push(ring[0], ring[1]);
  return { x, y, r, cls, pts: ring };
}

/**
 * Where people cross the streets, and which crossings have signals: at each arm of a junction a
 * little way in, as often as real towns of the style mark one there, and between junctions at the
 * rate they do per kilometre of each class, `vary` choosing. Junctions with signals light their
 * crossings; a crossing between junctions has its own signals as often as real ones do. Pins
 * can claim these same sites before the usual spacing decides which automatic crossings stay.
 */
export function crossingsOf(ways: Way[], signals: number[], roundabouts: Roundabout[], zoneAt: (x: number, y: number) => Label | undefined, style: string, vary: (x: number, y: number, salt: number) => number,
    requests?: { pins: readonly Pick<PlacedPin, 'id' | 'x' | 'y'>[]; reach: number; made: string[]; onSheet?: (x: number, y: number) => boolean }): Controls['crossings'] {
  const h = habits(style);
  const lit = (x: number, y: number) => {
    for (let k = 0; k < signals.length; k += 2) if (Math.hypot(signals[k] - x, signals[k + 1] - y) < 1) return true;
    return false;
  };
  // Way ends meeting at a point, so a street's end is known to be a junction.
  const key = (x: number, y: number) => `${Math.round(x * 2)},${Math.round(y * 2)}`;
  const meet = new Map<string, number>();
  // And how far the widest of them reaches from the junction's middle, so crossings start beyond it.
  const reach = new Map<string, number>();
  for (const w of ways) {
    if (w.kind !== 'road' || w.bridge) continue;
    for (const k of [key(w.pts[0], w.pts[1]), key(w.pts[w.pts.length - 2], w.pts[w.pts.length - 1])]) {
      meet.set(k, (meet.get(k) ?? 0) + 1);
      reach.set(k, Math.max(reach.get(k) ?? 0, w.width / 2));
    }
  }
  const onRing = (x: number, y: number) => roundabouts.some((o) => Math.abs(Math.hypot(o.x - x, o.y - y) - o.r) < 1);
  const out: Controls['crossings'] = [];
  const midBlock = requests && new Set<Controls['crossings'][number]>();
  type Site = Controls['crossings'][number] & { spacing: number };
  const sites: Site[] = [];
  const fallback: Site[] = [];
  const near = (x: number, y: number, d: number) => out.some((c) => Math.hypot(c.x - x, c.y - y) < d);
  for (const w of ways) {
    if (w.kind !== 'road' || w.bridge || w.pts.length < 4 || onRing(w.pts[2], w.pts[3])) continue;
    const p = w.pts;
    const cum = [0];
    for (let k = 2; k < p.length; k += 2) cum.push(cum[cum.length - 1] + Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]));
    const L = cum[cum.length - 1];
    const at = (d: number): [number, number] => {
      let k = 1;
      while (k < cum.length - 1 && cum[k] < d) k++;
      const t = (d - cum[k - 1]) / (cum[k] - cum[k - 1] || 1);
      return [p[k * 2 - 2] + (p[k * 2] - p[k * 2 - 2]) * t, p[k * 2 - 1] + (p[k * 2 + 1] - p[k * 2 - 1]) * t];
    };
    const rank = rankOf(w.cls);
    for (const [ex, ey, from] of [
      [p[0], p[1], 1],
      [p[p.length - 2], p[p.length - 1], -1],
    ] as const) {
      const ring = onRing(ex, ey);
      const junction = (meet.get(key(ex, ey)) ?? 0) >= 2 || ring;
      if (!junction) continue;
      // Beyond the kerb of the widest street there, or of a roundabout's ring.
      const width = ring ? Math.max(...roundabouts.filter((o) => Math.abs(Math.hypot(o.x - ex, o.y - ey) - o.r) < 1).map((o) => ROAD_WIDTH[o.cls] ?? ROAD_WIDTH.minor)) / 2 : (reach.get(key(ex, ey)) ?? 0);
      const inFrom = Math.max(IN_FROM, width + 2.5);
      if (L < 2 * inFrom + 4) continue;
      const d = from > 0 ? inFrom : L - inFrom;
      const signalled = lit(ex, ey);
      const [x, y] = at(d);
      const zone = zoneOf(zoneAt(x, y));
      const chance = signalled ? h.crossAtSignals[rank] : (h.crossAtJunction[zone]?.[rank] ?? 0);
      if (requests && w.cls !== 'service') sites.push({ x, y, kind: signalled ? 'signals' : 'zebra', spacing: ARM_CROSSING_GAP });
      if (vary(x, y, 14952) >= chance || near(x, y, ARM_CROSSING_GAP)) continue;
      out.push({ x, y, kind: signalled ? 'signals' : 'zebra' });
    }
    // Between junctions, at the learnt rate per kilometre, spaced along the street.
    const zone = zoneOf(zoneAt(...at(L / 2)));
    const perKm = h.crossPerKm[zone]?.[rank] ?? 0;
    // Even a short street can take a requested crossing midway along a clear stretch.
    // Keep the junction approaches and regular crossing sites as the first choice.
    if (requests && w.cls !== 'service' && L >= 2 * IN_FROM + 4) {
      const [x, y] = at(L / 2);
      fallback.push({ x, y, kind: 'zebra', spacing: APART });
    }
    for (let d = APART; d < L - APART; d += APART) {
      const [x, y] = at(d);
      if (requests && w.cls !== 'service') sites.push({ x, y, kind: 'zebra', spacing: APART });
      if (vary(x, y, 14953) >= (perKm * APART) / 1000 || near(x, y, APART)) continue;
      out.push({ x, y, kind: vary(x, y, 14954) < h.signalsBetween[rank] ? 'signals' : 'zebra' });
      midBlock?.add(out[out.length - 1]);
    }
  }
  if (requests) {
    const claimed: Site[] = [];
    const free = (x: number, y: number, spacing: number) => claimed.every(s => Math.hypot(s.x - x, s.y - y) >= Math.max(s.spacing, spacing));
    for (const p of requests.pins) {
      let best: Site | undefined, distance = requests.reach;
      for (const choices of [sites, fallback]) {
        for (const site of choices) {
          const d = Math.hypot(site.x - p.x, site.y - p.y);
          if (d < distance && (!requests.onSheet || requests.onSheet(site.x, site.y)) && free(site.x, site.y, site.spacing)) {
            best = site;
            distance = d;
          }
        }
        if (best) break;
      }
      if (best) {
        claimed.push(best);
        requests.made.push(p.id);
      }
    }
    // A requested crossing takes the place of any automatic one on the same approach.
    return [...claimed.map(({ x, y, kind }) => ({ x, y, kind, pinned: true as const })), ...out.filter(c => free(c.x, c.y, midBlock?.has(c) ? APART : ARM_CROSSING_GAP))];
  }
  return out;
}

/** A crossing people need stands within this far of where they need it, m, and keeps this clear of others and of a street's ends. */
const NEED_REACH = 30;
const NEED_APART = 30;
const NEED_END = 12;

/** First at-grade road or separate railway met by a unit ray within reach, in ground metres. */
export function firstGroundWay(ways: Iterable<Way>, x: number, y: number, nx: number, ny: number, reach: number) {
  let hit: Way | undefined, segment = 0, part = 0;
  for (const w of ways) {
    if (w.bridge || w.kind === 'path' || (w.kind === 'rail' && w.streetTram)) continue;
    const p = w.pts;
    for (let k = 0; k + 3 < p.length; k += 2) {
      const dx = p[k + 2] - p[k], dy = p[k + 3] - p[k + 1];
      const ax = p[k] - x, ay = p[k + 1] - y;
      const det = nx * dy - ny * dx;
      let t: number, d: number;
      if (Math.abs(det) < 1e-9) {
        if (Math.abs(ax * ny - ay * nx) > 1e-8) continue;
        const start = ax * nx + ay * ny, end = start + dx * nx + dy * ny;
        if (start === end || Math.max(start, end) < 0) continue;
        d = Math.max(0, Math.min(start, end));
        t = (d - start) / (end - start);
      } else {
        t = (ax * ny - ay * nx) / det;
        d = (ax * dy - ay * dx) / det;
      }
      if (t < 0 || t > 1 || d < 0 || d > reach) continue;
      if (d === reach && hit?.kind === 'rail') continue;
      hit = w; segment = k; part = t; reach = d;
    }
  }
  return hit ? { way: hit, segment, part, distance: reach } : null;
}

/** Trace a school's direct approach as far as the first carriageway or separate railway.
 * A school fitted to a particular street can request a crossing only on that street. */
export function schoolApproach(b: Building, ways: readonly Way[], crossings: Controls['crossings'],
    wanted: (x: number, y: number) => boolean, onSheet: (x: number, y: number) => boolean,
    blocked: (line: number[]) => boolean): SchoolApproach {
  const site = b.school!, hall = b.shape[0].pts, school = centre(hall);
  const from = site.host === 'lot' ? site.gate : site.entrance;
  const requested = from && wanted(...from);
  let streetPoint: SchoolApproach['streetPoint'] = null;
  const report = (access: SchoolApproach['access'], outcome: SchoolApproach['outcome']): SchoolApproach =>
    ({ school, from, streetPoint, access, outcome: from && !requested ? 'not requested' : outcome });
  if (!from) return report('no gate', 'no gate');
  const [x, y] = from;
  // The first wall faces the street on a lot. A street-side hall can have either winding.
  let nx = hall[3] - hall[1], ny = hall[0] - hall[2], reach = NEED_REACH;
  if (site.host === 'street') {
    const p = site.street, k = site.segmentOffset;
    nx = p[k + 3] - p[k + 1];
    ny = p[k] - p[k + 2];
    if ((p[k] - x) * nx + (p[k + 1] - y) * ny < 0) { nx = -nx; ny = -ny; }
    if (site.footway) reach = Math.hypot(site.footway[2] - x, site.footway[3] - y) + 1e-6;
  }
  const length = Math.hypot(nx, ny);
  if (!length) return report('no facing street', 'no facing street');
  nx /= length;
  ny /= length;
  const first = firstGroundWay(ways, x, y, nx, ny, reach);
  if (!first) return report('no facing street', 'no facing street');
  const { way: hit, segment, part, distance } = first;
  reach = distance;
  const p = hit.pts;
  streetPoint = [x + reach * nx, y + reach * ny];
  if (hit.kind !== 'road') return report('unsuitable way', 'unsuitable way');
  if (Math.abs(nx * (p[segment + 3] - p[segment + 1]) - ny * (p[segment + 2] - p[segment])) < 1e-9) return report('unsuitable way', 'unsuitable way');
  const unsuitable = hit.cls === 'service' || hit.sub === 'pedestrian';
  if (site.host === 'street' && p !== site.street && (p.length !== site.street.length || !p.every((v, i) => v === site.street[i]))) return report('different street', unsuitable ? 'unsuitable way' : 'different street');
  let before = 0;
  for (let k = 0; k < segment; k += 2) before += Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]);
  before += part * Math.hypot(p[segment + 2] - p[segment], p[segment + 3] - p[segment + 1]);
  const crossingLimit = unsuitable ? 'unsuitable way' : Math.min(before, lengthOf(p) - before) < NEED_END ? 'near junction' : null;
  if (!onSheet(...streetPoint) || !onSheet(...from)) return report('off sheet', crossingLimit ?? 'off sheet');
  // Step off the school's own wall before testing for intervening footprints.
  if (blocked([x + nx * 1e-6, y + ny * 1e-6, ...streetPoint])) return report('blocked', crossingLimit ?? 'blocked');
  if (crossingLimit) return report('clear', crossingLimit);
  const [cx, cy] = streetPoint;
  if (crossings.some(c => Math.hypot(c.x - cx, c.y - cy) < NEED_APART)) return report('clear', 'near crossing');
  return report('clear', 'added');
}

/**
 * Crossings where people come and go (§7.5 of docs/plans/image-auto-placement.md): beside a bus stop or at a park gate. Each is put on the nearest street within reach (30 m,
 * or a want's own), clear of its ends, where no crossing is near already, and added to the
 * crossings the street plan has.
 */
export function crossingsAt(ways: readonly Way[], crossings: Controls['crossings'], wants: readonly (readonly [number, number, number?])[], onSheet: (x: number, y: number) => boolean = () => true): Controls['crossings'] {
  const out = [...crossings];
  for (const [px, py, reach] of wants) {
    let best: [number, number] | undefined, bd = reach ?? NEED_REACH;
    for (const w of ways) {
      if (w.kind !== 'road' || w.bridge || w.cls === 'service' || w.sub === 'pedestrian') continue;
      const p = w.pts;
      let along = 0;
      const L = p.reduce((a, _v, k) => (k >= 2 && k % 2 === 0 ? a + Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]) : a), 0);
      for (let k = 2; k < p.length; k += 2) {
        const ax = p[k - 2], ay = p[k - 1], dx = p[k] - ax, dy = p[k + 1] - ay, l = Math.hypot(dx, dy);
        if (l < 1e-6) continue;
        const t = Math.max(0, Math.min(l, ((px - ax) * dx + (py - ay) * dy) / l));
        const x = ax + (dx * t) / l, y = ay + (dy * t) / l, d = Math.hypot(x - px, y - py);
        if (d < bd && along + t >= NEED_END && along + t <= L - NEED_END) {
          bd = d;
          best = [x, y];
        }
        along += l;
      }
    }
    if (!best || !onSheet(...best) || out.some((c) => Math.hypot(c.x - best![0], c.y - best![1]) < NEED_APART)) continue;
    out.push({ x: best[0], y: best[1], kind: 'zebra', requestedAt: [px, py] });
  }
  return out;
}

/** Main streets, whose junctions near a fire station or hospital get traffic lights. */
const LIT = new Set(['trunk', 'primary', 'secondary', 'tertiary']);
/** How far from the station a junction it lights may be, m. */
const LIT_REACH = 150;

/**
 * Traffic lights at the junction of main streets nearest each place engines and ambulances come
 * out of, within reach, where it has none yet (§7.5). The junctions are the street graph's nodes
 * where three streets or more meet, two of them main ones.
 */
export function signalsNear(g: Graph, signals: readonly number[], places: readonly (readonly [number, number])[]): number[] {
  const out = [...signals];
  const arms = new Map<number, { n: number; main: number }>();
  for (const e of g.edges) for (const v of [e.a, e.b]) {
    const a = arms.get(v) ?? { n: 0, main: 0 };
    a.n++;
    if (LIT.has(e.cls)) a.main++;
    arms.set(v, a);
  }
  for (const [px, py] of places) {
    let best = -1, bd = LIT_REACH;
    for (const [v, a] of arms) {
      if (a.n < 3 || a.main < 2) continue;
      const d = Math.hypot(g.nodes[2 * v] - px, g.nodes[2 * v + 1] - py);
      if (d < bd) {
        bd = d;
        best = v;
      }
    }
    if (best < 0) continue;
    const x = g.nodes[2 * best], y = g.nodes[2 * best + 1];
    let lit = false;
    for (let k = 0; k < out.length; k += 2) if (Math.hypot(out[k] - x, out[k + 1] - y) < 1) lit = true;
    if (!lit) out.push(x, y);
  }
  return out;
}
