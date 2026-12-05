/**
 * Airfields in image towns (§18.1 of docs/plans/image-auto-placement.md): a runway on open farmland
 * or meadow well clear of the town, with a taxiway out to an apron, hangars behind it and a service
 * road from the nearest street. An airfield pin lays one out near it; the town's own come by the
 * homes they serve, many more in North America and Australia than in Europe, on the paler ground
 * the picture leaves for them as far as Likeness lets it count.
 */
import type { Camera } from './camera';
import type { Occupancy, Vary } from './image-blocks';
import { containsSite, Footprints, Index, overlapsSite } from './image-check';
import { corridor } from './image-ferries';
import { apart, type Amount } from './image-amenities';
import { choose, settlementNear, type Homes } from './image-siting';
import { toneAt, type Target } from './image-read';
import { labelAt, type Zones } from './image-zones';
import type { StyleId } from './styles';
import type { Area, Town, Way } from './tiles';

/** Homes an airfield serves, by style: municipal airports in most North American and Australian towns, airfields and gliding sites far apart elsewhere. Hand estimates. */
const AIRFIELD_HOMES: Partial<Record<StyleId, number>> = {
  american: 8000, antipodean: 8000, nordic: 20000, french: 25000, british: 30000, central: 30000, alpine: 30000, arid: 30000, dutch: 40000, mediterranean: 40000, tropical: 40000, eastern: 50000, eastAsian: 100000,
};
const AIRFIELD_HOMES_DEFAULT = 30000;
/** The share of a style's small airfields that are gliding sites. */
const GLIDING: Partial<Record<StyleId, number>> = { central: 0.5, alpine: 0.4, british: 0.3, nordic: 0.3, dutch: 0.3, french: 0.3, eastern: 0.3 };
const GLIDING_DEFAULT = 0.1;
/** Runway lengths tried, longest first, m; a runway this long or longer is a public airfield's, paved and wider. */
const RUNWAYS = [900, 700, 550];
const PUBLIC = 900;
/** Runway widths of a public airfield and a private strip, m (`RUNWAY_WIDTH` in tiles.ts). */
const WIDTH = { public: 30, private: 22 };
/** The ground an airfield keeps clear beyond the runway's ends, and across it on the far side and the apron's side, m. */
const OVERRUN = 60;
const FAR_SIDE = 50;
const NEAR_SIDE = 90;
/** Apron: half its length, and how far from the runway's middle it starts and ends, m; hangars behind it. */
const APRON: [half: number, from: number, to: number] = [45, 30, 62];
const HANGAR: [length: number, gap: number, from: number, to: number] = [22, 3, 65, 83];
/** How far the service road may run to the nearest street, m. */
const ACCESS = 800;
/** How far from built land the town's own airfields keep, and a pinned one, m; how far apart two stand. */
const TOWN_GAP = 150;
const PINNED_GAP = 40;
const AIRFIELD_SPACING = 4000;
/** Covers an airfield may take: fields and meadow it clears, or cuts a hole in. Larger parcels than this it holes rather than clears, m². */
const CLEARS = new Set(['farmland', 'orchard', 'vineyard', 'meadow', 'scrub']);
const PARCEL = 80_000;
/** Labels of open ground an airfield stands on. */
const OPEN = new Set(['field', 'meadow']);

/** An airfield laid out: its middle, the runway's direction, which side the apron is on, the runway's length, and the street its road runs to. */
type Plan = { cx: number; cy: number; ux: number; uy: number; side: number; L: number; a0: number; road: [number, number] };

/** Airfields for a town: what stands in their way, gathered once a drawing. */
export class Airfields {
  private blocked = new Footprints();
  private covers = new Index();
  private roads: Way[];
  constructor(private town: Town, private cam: Camera, private z: Zones, private target: Target) {
    for (const w of town.ways) {
      if (w.cls === 'track') continue;
      const width = Math.max(4, w.width + 2);
      for (let k = 2; k < w.pts.length; k += 2) if (w.pts[k - 2] !== w.pts[k] || w.pts[k - 1] !== w.pts[k + 1]) this.blocked.add(corridor(w.pts[k - 2], w.pts[k - 1], w.pts[k], w.pts[k + 1], width));
    }
    for (const s of town.streams)
      for (let k = 2; k < s.pts.length; k += 2) if (s.pts[k - 2] !== s.pts[k] || s.pts[k - 1] !== s.pts[k + 1]) this.blocked.add(corridor(s.pts[k - 2], s.pts[k - 1], s.pts[k], s.pts[k + 1], s.width + 4));
    for (const shape of [...town.water, ...town.wood, ...town.green, ...town.plazas, ...town.buildings.map((b) => b.shape), ...town.landuse.map((a) => a.shape), ...town.aprons]) this.blocked.add(shape[0].pts);
    town.cover.forEach((a, i) => {
      if (CLEARS.has(a.cls)) this.covers.add(i, a.shape[0].pts);
      else this.blocked.add(a.shape[0].pts);
    });
    this.roads = town.ways.filter((w) => w.kind === 'road' && !w.bridge && w.cls !== 'motorway' && w.cls !== 'trunk' && w.service !== 'parking_aisle');
  }

  /** A point in a plan's frame: `a` along the runway, `b` across it towards the apron. */
  private at(p: Pick<Plan, 'cx' | 'cy' | 'ux' | 'uy' | 'side'>, a: number, b: number): [number, number] {
    return [p.cx + p.ux * a - p.uy * b * p.side, p.cy + p.uy * a + p.ux * b * p.side];
  }
  private quad(p: Pick<Plan, 'cx' | 'cy' | 'ux' | 'uy' | 'side'>, a0: number, a1: number, b0: number, b1: number): number[] {
    return [...this.at(p, a0, b0), ...this.at(p, a1, b0), ...this.at(p, a1, b1), ...this.at(p, a0, b1)];
  }
  /** The ground an airfield takes. */
  private site(p: Plan): number[] {
    return this.quad(p, -p.L / 2 - OVERRUN, p.L / 2 + OVERRUN, -FAR_SIDE, NEAR_SIDE);
  }

  /** The nearest street point within `ACCESS` of a point, if any. */
  private nearestRoad(x: number, y: number): [number, number] | null {
    let best: [number, number] | null = null, bd = ACCESS;
    for (const w of this.roads) {
      const p = w.pts;
      for (let k = 2; k < p.length; k += 2) {
        const ax = p[k - 2], ay = p[k - 1], dx = p[k] - ax, dy = p[k + 1] - ay;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
        const qx = ax + dx * t, qy = ay + dy * t, d = Math.hypot(qx - x, qy - y);
        if (d < bd) [best, bd] = [[qx, qy], d];
      }
    }
    return best;
  }

  /**
   * An airfield with its middle at a point and its runway along (ux, uy), `L` long, if the ground
   * holds it: all on one panel of the sheet and on the picture, on open field or meadow at least `gap`
   * from built land, clear of everything but farm tracks and the fields it clears, and with a street
   * its road can reach.
   */
  plan(cx: number, cy: number, ux: number, uy: number, L: number, gap: number, h?: Homes): Plan | null {
    const { z, cam } = this;
    const road = this.nearestRoad(cx, cy);
    if (!road) return null;
    // The apron faces the street, a quarter of the way along if that is nearer it.
    const side = (road[0] - cx) * -uy + (road[1] - cy) * ux >= 0 ? 1 : -1;
    const along = (road[0] - cx) * ux + (road[1] - cy) * uy;
    const a0 = [-L / 4, 0, L / 4].reduce((m, a) => (Math.abs(a - along) < Math.abs(m - along) ? a : m), 0);
    const p: Plan = { cx, cy, ux, uy, side, L, a0, road };
    const ring = this.site(p);
    // The runway may run off the drawing, as mapped ones do, but its middle and the apron show, on one panel and on the picture.
    const panel = cam.panelAtGround(cx, cy);
    if (panel < 0) return null;
    for (const [x, y] of [this.at(p, a0, (APRON[1] + APRON[2]) / 2), this.at(p, a0 - APRON[0], APRON[2]), this.at(p, a0 + APRON[0], APRON[2])])
      if (cam.panelAtGround(x, y) !== panel || toneAt(this.target, cam.sx(x, y), cam.sy(x, y, 0)) === null) return null;
    // Open ground under all of it, within the land plan, apart from the town.
    for (let a = -L / 2 - OVERRUN; a <= L / 2 + OVERRUN; a += 25)
      for (let b = -FAR_SIDE; b <= NEAR_SIDE; b += 20) {
        const [x, y] = this.at(p, a, b);
        if (!OPEN.has(labelAt(z, x, y) ?? '')) return null;
        if (h && settlementNear(h, x, y, gap)) return null;
      }
    if (this.blocked.touches(ring)) return null;
    for (const i of this.covers.around(ring)) {
      const a = this.town.cover[i];
      if (overlapsSite(a.shape, ring) && !containsSite(a.shape, ring) && area(a) > PARCEL) return null;
    }
    // The road from the apron's end to the street crosses nothing in the way.
    const [sx, sy] = this.at(p, a0 + APRON[0] + 8, (APRON[1] + APRON[2]) / 2);
    const d = Math.hypot(road[0] - sx, road[1] - sy);
    if (d > 6) {
      const ex = road[0] - (road[0] - sx) / d * 4, ey = road[1] - (road[1] - sy) / d * 4;
      if (this.blocked.touches(corridor(sx, sy, ex, ey, 6))) return null;
    }
    return p;
  }

  /** Lay an airfield out on a plan, for a pin `id` or as the town's own, a gliding site if `gliders`. */
  build(p: Plan, occ: Occupancy, gliders: boolean, id?: string): void {
    const { town } = this;
    const ring = this.site(p);
    // The fields under it are cleared, and the meadow round it takes it as a hole.
    const gone = new Set<Area>();
    for (const i of this.covers.around(ring)) {
      const a = town.cover[i];
      if (!overlapsSite(a.shape, ring)) continue;
      if (containsSite(a.shape, ring)) a.shape.push({ pts: reverse(ccw(ring)), seam: new Uint8Array(4) });
      else gone.add(a);
    }
    town.cover = town.cover.filter((a) => !gone.has(a));
    // Farm tracks across it stop at its edge.
    town.ways = town.ways.flatMap((w) => (w.cls === 'track' ? outside(w, ring, p, this) : [w]));
    const L = p.L, W = L >= PUBLIC ? WIDTH.public : WIDTH.private;
    const [ax, ay] = this.at(p, -L / 2, 0), [bx, by] = this.at(p, L / 2, 0);
    town.runways.push({ kind: 'road', cls: 'runway', width: W, pts: [ax, ay, bx, by] });
    town.runways.push({ kind: 'road', cls: 'taxiway', width: 10, pts: [...this.at(p, p.a0, 0), ...this.at(p, p.a0, APRON[1])] });
    const apron = this.quad(p, p.a0 - APRON[0], p.a0 + APRON[0], APRON[1], APRON[2]);
    town.aprons.push([{ pts: ccw(apron), seam: new Uint8Array(4) }]);
    const [hangarLength, gap, from, to] = HANGAR;
    const count = 2 + (gliders || L >= PUBLIC ? 1 : 0);
    for (let i = 0; i < count; i++) {
      const a = p.a0 - APRON[0] + 4 + i * (hangarLength + gap);
      const pts = ccw(this.quad(p, a, a + hangarLength, from, to));
      const [hx, hy] = this.at(p, a + hangarLength / 2, (from + to) / 2);
      town.buildings.push({ shape: [{ pts, seam: new Uint8Array(4) }], h: 7.5, min: 0 });
      town.tagged.push({ x: hx, y: hy, building: 'industrial', roof: 'gabled', from: 'image' });
    }
    const [sx, sy] = this.at(p, p.a0 + APRON[0] + 8, (APRON[1] + APRON[2]) / 2);
    const road: Way = { kind: 'road', cls: 'service', width: 5, pts: [sx, sy, p.road[0], p.road[1]] };
    town.ways.push(road);
    const [mx, my] = this.at(p, p.a0, (APRON[1] + APRON[2]) / 2);
    town.airports.push({ x: mx, y: my, cls: L >= PUBLIC ? 'public' : 'private', gliders, heli: false });
    // The runway's ground and the apron are held for the airfield; the hangars stand behind them.
    const held = this.quad(p, -p.L / 2 - OVERRUN, p.L / 2 + OVERRUN, -FAR_SIDE, HANGAR[2] - 1);
    town.landuse.push({ cls: 'airfield', shape: [{ pts: ccw(held), seam: new Uint8Array(4) }], ...(id ? { sitePin: id } : { reserved: true }) });
    occ.fill([ring]);
    occ.fill([corridor(sx, sy, p.road[0], p.road[1], 6)]);
    this.blocked.add(ring);
  }

  /** An airfield near a pin, its apron within `reach` of it, as long a runway as the ground holds. Whether one stood. */
  pinned(x: number, y: number, reach: number, occ: Occupancy, vary: Vary, style: StyleId, id: string): boolean {
    const turn = Math.PI * vary(x, y, 14262);
    const tries: [number, number, number][] = [];
    for (let r = 0; r <= reach + 300; r += 50)
      for (let k = 0; k < (r ? 8 : 1); k++) tries.push([r, x + r * Math.cos(k * Math.PI / 4), y + r * Math.sin(k * Math.PI / 4)]);
    for (const L of RUNWAYS)
      for (const [, cx, cy] of tries)
        for (let k = 0; k < 6; k++) {
          const t = turn + k * Math.PI / 6;
          const p = this.plan(cx, cy, Math.cos(t), Math.sin(t), L, PINNED_GAP);
          if (!p) continue;
          const [mx, my] = this.at(p, p.a0, (APRON[1] + APRON[2]) / 2);
          if (Math.hypot(mx - x, my - y) > reach + L / 2) continue;
          this.build(p, occ, vary(x, y, 14263) < (GLIDING[style] ?? GLIDING_DEFAULT) && L < PUBLIC, id);
          return true;
        }
    return false;
  }

  /**
   * The town's own: as many as its homes on the sheet call for in the style (`AIRFIELD_HOMES`), times
   * Amenities, by the seed for the fraction, each on open ground at least `TOWN_GAP` from built land
   * and `AIRFIELD_SPACING` from another, leaning to where the picture is pale (`pale`).
   */
  own(h: Homes, style: StyleId, amount: Amount, occ: Occupancy, vary: Vary, pale: (x: number, y: number) => number): void {
    const fields = this.town.airports.map((a): [number, number] => [a.x, a.y]);
    let expected = 0;
    for (const s of h.settlements) if (s.rank >= 2) expected += (s.seen * amount(...s.core)) / (AIRFIELD_HOMES[style] ?? AIRFIELD_HOMES_DEFAULT);
    const wanted = Math.floor(expected) + (vary(0, 0, 14260) < expected % 1 ? 1 : 0) - fields.length;
    if (wanted <= 0) return;
    // Candidate middles on a grid fixed to the map, over the open ground on the sheet.
    const { z, cam } = this;
    const spots: { x: number; y: number; v: number }[] = [];
    const step = 150;
    const [x0, y0, x1, y1] = cam.region(0);
    for (let u = Math.floor(x0 / step) * step; u < x1; u += step)
      for (let w = Math.floor(y0 / step) * step; w < y1; w += step) {
        const x = u + step * vary(u, w, 14264), y = w + step * vary(u, w, 14265);
        if (cam.panelAtGround(x, y) < 0 || !OPEN.has(labelAt(z, x, y) ?? '') || settlementNear(h, x, y, 400)) continue;
        spots.push({ x, y, v: 1 + 0.3 * vary(x, y, 14266) + pale(x, y) });
      }
    let tries = 40;
    choose(spots, ({ x, y, v }) => (amount(x, y) <= 0 || fields.some(([a, b]) => Math.hypot(a - x, b - y) < apart(AIRFIELD_SPACING, amount(x, y))) ? -Infinity : v), ({ x, y }) => {
      if (tries-- <= 0) return false;
      const turn = Math.PI * vary(x, y, 14267);
      for (const L of RUNWAYS)
        for (let k = 0; k < 6; k++) {
          const t = turn + k * Math.PI / 6;
          const p = this.plan(x, y, Math.cos(t), Math.sin(t), L, TOWN_GAP, h);
          if (!p) continue;
          this.build(p, occ, vary(x, y, 14268) < (GLIDING[style] ?? GLIDING_DEFAULT) && L < PUBLIC);
          fields.push([x, y]);
          return true;
        }
      return false;
    }, -Infinity, wanted);
  }

  /** A point in a plan's frame, for clipping tracks. */
  local(p: Plan, x: number, y: number): [number, number] {
    const dx = x - p.cx, dy = y - p.cy;
    return [dx * p.ux + dy * p.uy, (-dx * p.uy + dy * p.ux) * p.side];
  }
}

/** The area of an area's outer ring, m². */
const area = (a: Area) => Math.abs(signed(a.shape[0].pts));
function signed(p: number[]): number {
  let s = 0;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) s += p[j] * p[i + 1] - p[i] * p[j + 1];
  return s / 2;
}
/** A ring counter-clockwise, as outer rings are. */
const ccw = (p: number[]) => (signed(p) >= 0 ? p : reverse(p));
function reverse(p: number[]): number[] {
  const out: number[] = [];
  for (let i = p.length - 2; i >= 0; i -= 2) out.push(p[i], p[i + 1]);
  return out;
}

/** The parts of a farm track outside an airfield's ground, pieces of 10 m or more. */
function outside(w: Way, ring: number[], p: Plan, f: Airfields): Way[] {
  const [a0, b0] = f.local(p, ring[0], ring[1]), [a1, b1] = f.local(p, ring[4], ring[5]);
  const [amin, amax, bmin, bmax] = [Math.min(a0, a1), Math.max(a0, a1), Math.min(b0, b1), Math.max(b0, b1)];
  const pieces: number[][] = [];
  let cur: number[] = [];
  const flush = () => {
    let len = 0;
    for (let k = 2; k < cur.length; k += 2) len += Math.hypot(cur[k] - cur[k - 2], cur[k + 1] - cur[k - 1]);
    if (len >= 10) pieces.push(cur);
    cur = [];
  };
  for (let k = 2; k < w.pts.length; k += 2) {
    const ax = w.pts[k - 2], ay = w.pts[k - 1], bx = w.pts[k], by = w.pts[k + 1];
    const [ua, va] = f.local(p, ax, ay), [ub, vb] = f.local(p, bx, by);
    // Liang–Barsky: the part of the segment inside the box, t in [t0, t1].
    let t0 = 0, t1 = 1;
    const du = ub - ua, dv = vb - va;
    for (const [q, r] of [[-du, ua - amin], [du, amax - ua], [-dv, va - bmin], [dv, bmax - va]]) {
      if (q === 0) {
        if (r < 0) t1 = -1;
      } else {
        const t = r / q;
        if (q < 0) t0 = Math.max(t0, t);
        else t1 = Math.min(t1, t);
      }
    }
    const lerp = (t: number) => [ax + (bx - ax) * t, ay + (by - ay) * t];
    if (t0 >= t1) {
      // Wholly outside.
      if (!cur.length) cur.push(ax, ay);
      cur.push(bx, by);
      continue;
    }
    if (t0 > 0) {
      if (!cur.length) cur.push(ax, ay);
      cur.push(...lerp(t0));
    }
    flush();
    if (t1 < 1) cur.push(...lerp(t1), bx, by);
  }
  flush();
  return pieces.map((pts) => ({ ...w, pts }));
}
