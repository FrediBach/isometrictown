/**
 * Harbours in image towns: jetties out from a shore that a street comes near, joined by a quay,
 * with the boats the renderer moors all along the water's edge round them (§17.3 of
 * docs/plans/image-auto-placement.md). A harbour pin takes the shore nearest it; the town's own go
 * where its settlements meet open water, more in seafaring styles.
 */
import { ringArea } from './geo';
import type { Camera } from './camera';
import type { Occupancy, Vary } from './image-blocks';
import { containsSite, Footprints, Index } from './image-check';
import { corridor } from './image-ferries';
import { apart, type Amount } from './image-amenities';
import { choose, settlementNear, type Homes } from './image-siting';
import { pathLength, walk } from './streets';
import type { StyleId } from './styles';
import type { Town, Way } from './tiles';

/** Open water this large or larger takes a harbour, m². */
const HARBOUR_WATER = 10_000;
/** How far apart shore points are tried, m, how far a street may be from the quay, and how far for a pinned harbour with no street nearer. */
const SHORE_STEP = 8;
const ACCESS_REACH = 45;
const PINNED_ACCESS = 250;
/** Jetties: how far apart along the shore, m, and the shortest and longest. */
const JETTY_GAP = 3;
const JETTY_LENGTH: [number, number] = [16, 30];
/** How far behind the water's edge the quay runs, m. */
const QUAY_BACK = 3;

/** Harbours a settlement of each rank has where it meets open water, before the style's share: hamlet, village, small town, town, city. */
const HARBOUR_RANK = [0, 0.35, 0.6, 0.9, 1.4];
/** How much readier each style is to build harbours than a middling one: hand estimates until the amenity lab learns them. */
const HARBOUR_STYLE: Partial<Record<StyleId, number>> = { nordic: 1.4, dutch: 1.3, mediterranean: 1.3, british: 1.2, alpine: 1.1, antipodean: 1.1, french: 1, american: 1, eastAsian: 1, tropical: 0.9, central: 0.8, eastern: 0.6, arid: 0.5 };
/** The least distance between two harbours, m, at real towns' Amenities. */
const HARBOUR_SPACING = 1500;
/** How far beyond a settlement's built land its harbour may stand, m. */
const HARBOUR_EDGE = 150;

type Shore = { x: number; y: number; ux: number; uy: number; nx: number; ny: number };

/** What a harbour needs to know of the town round the water, gathered once a drawing. */
export class Shores {
  /** Points along the streets a quay can be reached from. */
  private access: number[] = [];
  private nearby = new Index();
  /** Railways, bridges, the fast roads, streams and piers: nothing crosses them. */
  private blocked = new Footprints();
  private water = new Footprints();
  /** Each large enough water body's shore, walked at `SHORE_STEP`. */
  readonly shores: { index: number; pts: Shore[] }[] = [];

  constructor(private town: Town, private cam: Camera) {
    for (const w of town.ways) {
      if (w.bridge || w.kind === 'rail' || w.cls === 'motorway' || w.cls === 'trunk' || w.sub === 'pier') {
        for (let i = 2; i < w.pts.length; i += 2) {
          const ax = w.pts[i - 2], ay = w.pts[i - 1], bx = w.pts[i], by = w.pts[i + 1];
          if (ax !== bx || ay !== by) this.blocked.add(corridor(ax, ay, bx, by, Math.max(5, w.width + 2)));
        }
      } else if (w.kind === 'road' && w.cls !== 'service') {
        const length = pathLength(w.pts);
        const step = Math.max(1, length / Math.max(1, Math.ceil(length / 12)));
        walk(w.pts, 0, step, 0, (x, y) => this.nearby.add(this.access.push(x, y) / 2 - 1, [x, y], ACCESS_REACH));
      }
    }
    for (const stream of town.streams) {
      const p = stream.pts;
      for (let k = 2; k < p.length; k += 2) if (p[k - 2] !== p[k] || p[k - 1] !== p[k + 1]) this.blocked.add(corridor(p[k - 2], p[k - 1], p[k], p[k + 1], stream.width + 2));
    }
    town.water.forEach((shape, index) => {
      this.water.add(shape[0].pts);
      if (shape.reduce((sum, ring) => sum + ringArea(ring.pts), 0) < HARBOUR_WATER) return;
      const ring = shape[0].pts, pts: Shore[] = [];
      // Image water has counter-clockwise outer banks, with the wet side on the left.
      walk([...ring, ring[0], ring[1]], SHORE_STEP / 2, SHORE_STEP, 0, (x, y, ux, uy) => {
        if (this.cam.panelAtGround(x, y) >= 0) pts.push({ x, y, ux, uy, nx: -uy, ny: ux });
      });
      if (pts.length) this.shores.push({ index, pts });
    });
  }

  /**
   * Lay a harbour out at the shore point `k` of water body `b`: a path from the nearest street to
   * the quay, the quay along the shore, and one to three jetties out over the water. Whether it stood.
   */
  private build(b: number, k: number, occ: Occupancy, vary: Vary, reach = ACCESS_REACH): boolean {
    const { index, pts } = this.shores[b];
    const shape = this.town.water[index];
    const s = pts[k];
    const ax = s.x - QUAY_BACK * s.nx, ay = s.y - QUAY_BACK * s.ny;
    // The nearest street whose path down to the quay stays dry and crosses nothing.
    let best = reach, road: [number, number] | undefined;
    const near = reach > ACCESS_REACH ? Array.from({ length: this.access.length / 2 }, (_, i) => i) : this.nearby.at(ax, ay);
    for (const i of near) {
      const px = this.access[i * 2], py = this.access[i * 2 + 1], d = Math.hypot(px - ax, py - ay);
      if (d >= best || d < 0.5) continue;
      const path = corridor(px, py, ax, ay, 2);
      if (this.water.touches(path) || this.blocked.touches(path)) continue;
      best = d;
      road = [px, py];
    }
    if (!road) return false;
    // A jetty here, and one or two more along the shore where they fit.
    const jetty = (j: number): number[] | null => {
      // Along the shore from the middle one, not across a gap where the shore leaves the sheet.
      const q = pts[j];
      if (!q || Math.hypot(q.x - s.x, q.y - s.y) > 1.5 * SHORE_STEP * Math.abs(j - k)) return null;
      const qx = q.x - QUAY_BACK * q.nx, qy = q.y - QUAY_BACK * q.ny;
      // A jetty leaves most of the water open beyond it, so on a narrow river it is a short one.
      for (const length of [JETTY_LENGTH[0] + (JETTY_LENGTH[1] - JETTY_LENGTH[0]) * vary(q.x, q.y, 14246), JETTY_LENGTH[0]]) {
        const bx = q.x + length * q.nx, by = q.y + length * q.ny;
        if (!containsSite(shape, corridor(q.x + q.nx, q.y + q.ny, q.x + 2 * length * q.nx, q.y + 2 * length * q.ny, 4)) || this.blocked.touches(corridor(qx, qy, bx, by, 5))) continue;
        return [qx, qy, bx, by];
      }
      return null;
    };
    const middle = jetty(k);
    if (!middle) return false;
    const more = vary(s.x, s.y, 14247);
    const sides = more < 0.35 ? [] : more < 0.75 ? [vary(s.x, s.y, 14248) < 0.5 ? -JETTY_GAP : JETTY_GAP] : [-JETTY_GAP, JETTY_GAP];
    const jetties = [middle];
    const quay = [ax, ay];
    for (const side of sides) {
      const other = jetty(k + side);
      if (!other) continue;
      // The quay runs behind the shore from the middle jetty to this one, clear of the water and
      // of anything nothing crosses.
      const dir = Math.sign(side), run: number[] = [];
      for (let j = k + dir; j !== k + side + dir; j += dir) run.push(pts[j].x - QUAY_BACK * pts[j].nx, pts[j].y - QUAY_BACK * pts[j].ny);
      let dry = true;
      for (let i = 0, x = ax, y = ay; i < run.length && dry; i += 2) {
        const c = corridor(x, y, run[i], run[i + 1], 2);
        dry = !this.water.touches(c) && !this.blocked.touches(c);
        [x, y] = [run[i], run[i + 1]];
      }
      if (!dry) continue;
      jetties.push(other);
      if (dir < 0) quay.unshift(...reversePairs(run));
      else quay.push(...run);
    }
    const ways: Way[] = [{ kind: 'path', cls: 'footway', width: 0, pts: [road[0], road[1], ax, ay] }];
    if (quay.length > 2) ways.push({ kind: 'path', cls: 'footway', width: 3, pts: quay });
    for (const j of jetties) ways.push({ kind: 'path', cls: 'footway', sub: 'pier', bridge: true, width: 3.5, pts: j, berths: true });
    for (const w of ways) {
      for (let i = 2; i < w.pts.length; i += 2) {
        const c = corridor(w.pts[i - 2], w.pts[i - 1], w.pts[i], w.pts[i + 1], Math.max(3, w.width + 1));
        occ.fill([c]);
        if (w.sub === 'pier') this.blocked.add(c);
      }
    }
    this.town.ways.push(...ways);
    this.town.pois.push({ x: s.x, y: s.y, cls: 'harbor', sub: 'harbour' });
    return true;
  }

  /**
   * A harbour on the shore nearest a point, within `reach`, where a street comes near it, or else
   * with a longer path of its own from the nearest street; whether one stood.
   */
  at(x: number, y: number, reach: number, occ: Occupancy, vary: Vary): boolean {
    const tries: [number, number, number][] = [];
    this.shores.forEach(({ pts }, b) => pts.forEach((s, k) => {
      const d = Math.hypot(s.x - x, s.y - y);
      if (d <= reach) tries.push([d, b, k]);
    }));
    tries.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    for (const access of [ACCESS_REACH, PINNED_ACCESS])
      for (const [, b, k] of tries.slice(0, 60)) if (this.build(b, k, occ, vary, access)) return true;
    return false;
  }

  /**
   * The town's own harbours: where a settlement of village rank or more meets open water, as many as
   * its rank and the style call for (`HARBOUR_RANK`, `HARBOUR_STYLE`), times Amenities, at the shore
   * nearest its core, apart from every other harbour, and where `dark` says the picture wants the
   * ink its jetties and boats lay down.
   */
  own(h: Homes, style: StyleId, amount: Amount, occ: Occupancy, vary: Vary, dark: (x: number, y: number) => number = () => 0): void {
    const harbours: [number, number][] = this.town.pois.filter((p) => p.cls === 'harbor').map((p) => [p.x, p.y]);
    const share = HARBOUR_STYLE[style] ?? 1;
    type Spot = { b: number; k: number; x: number; y: number; s: number; v: number };
    const spots: Spot[] = [];
    this.shores.forEach(({ pts }, b) => pts.forEach((p, k) => {
      const s = settlementNear(h, p.x, p.y, HARBOUR_EDGE);
      if (!s || s.rank < 1) return;
      const [cx, cy] = s.core;
      spots.push({ b, k, x: p.x, y: p.y, s: s.id, v: 1 - Math.hypot(p.x - cx, p.y - cy) / 2000 + 0.3 * vary(p.x, p.y, 14245) + dark(p.x, p.y) });
    }));
    // Each settlement's share, its whole part and, by the seed, one more for the fraction.
    const wanted = new Map<number, number>();
    for (const id of new Set(spots.map((p) => p.s))) {
      const s = h.settlements[id];
      const e = HARBOUR_RANK[s.rank] * share * amount(...s.core);
      wanted.set(id, Math.floor(e) + (vary(...s.core, 14249) < e % 1 ? 1 : 0));
    }
    let tries = 24;
    choose(spots, ({ x, y, s, v }) => {
      const f = amount(x, y);
      return f <= 0 || (wanted.get(s) ?? 0) <= 0 || harbours.some(([a, c]) => Math.hypot(a - x, c - y) < apart(HARBOUR_SPACING, f)) ? -Infinity : v;
    }, ({ b, k, x, y, s }) => {
      if (tries-- <= 0 || !this.build(b, k, occ, vary)) return false;
      harbours.push([x, y]);
      wanted.set(s, wanted.get(s)! - 1);
      return true;
    }, -Infinity);
  }
}

/** Pairs of a flat point list in the opposite order. */
function reversePairs(p: number[]): number[] {
  const out: number[] = [];
  for (let i = p.length - 2; i >= 0; i -= 2) out.push(p[i], p[i + 1]);
  return out;
}
