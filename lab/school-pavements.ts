import { toRing } from '../src/geo';
import { pavementOf } from '../src/image-blocks';
import { Footprints, Ground, Index, meet, overlapsSite } from '../src/image-check';
import { empty, type SchoolApproach, type Town, type Way } from '../src/tiles';

type Point = [number, number];
type Crossing = Pick<NonNullable<Town['controls']>['crossings'][number], 'x' | 'y' | 'kind'>;
/** A measured frontage-to-gate walk and the marked crossing it uses, if any. */
export type PavementWalk = { metres: number; points: number[]; crossing?: Crossing; junction?: Point };
type Segment = { line: number[]; way: Way; k: number };
const EPS = 1e-6;

const hasPavement = (way: Way) => way.kind === 'road' && !way.unpaved && !way.service &&
  way.sub !== 'pedestrian' && way.cls !== 'track' && way.cls !== 'motorway' && way.cls !== 'trunk';
const offsetOf = (way: Way) => way.width / 2 + pavementOf(way.cls) / 2;
const normal = (way: Way, k: number): Point => {
  const dx = way.pts[k + 2] - way.pts[k], dy = way.pts[k + 3] - way.pts[k + 1];
  const length = Math.hypot(dx, dy);
  return [-dy / length, dx / length];
};

// A straight street end can span several segments. Stop at the first change of bearing.
function cornerSegment(terminal: Segment, junction: Point, corner: Point, offset: number): Segment | null {
  const { way } = terminal, p = way.pts;
  const step = terminal.k === 0 && Math.hypot(p[0] - junction[0], p[1] - junction[1]) <= EPS ? 2 : -2;
  const n = normal(way, terminal.k);
  for (let k = terminal.k; k >= 0 && k + 3 < p.length; k += step) {
    const m = normal(way, k);
    if (Math.hypot(m[0] - n[0], m[1] - n[1]) > EPS) break;
    const line = p.slice(k, k + 4);
    const along = (corner[0] - line[0]) * m[1] - (corner[1] - line[1]) * m[0];
    if (along >= -EPS && along <= Math.hypot(line[2] - line[0], line[3] - line[1]) + EPS &&
        Math.abs(toRing(...corner, line) - offset) <= EPS) return { way, k, line };
  }
  return null;
}

/** Trace a frontage-to-gate walk with at most one marked crossing and one turn at a shared street end. */
export function schoolPavements(town: Town) {
  const segments: Segment[] = [], ways = new Index(), buildings = new Footprints(), shores = new Index();
  const streams = new Ground({ ...empty(), streams: town.streams });
  for (const b of town.buildings) buildings.add(b.shape[0].pts);
  town.water.forEach((shape, i) => shores.add(i, shape[0].pts));
  for (const way of town.ways) {
    if (way.bridge || way.kind === 'path' || (way.kind === 'rail' && way.streetTram)) continue;
    for (let k = 0; k + 3 < way.pts.length; k += 2) {
      const line = way.pts.slice(k, k + 4);
      ways.add(segments.push({ line, way, k }) - 1, line, way.width / 2 + EPS);
    }
  }
  const crossings = new Map<Way, { segment: Segment; crossing: Crossing }[]>();
  for (const { x, y, kind } of town.controls?.crossings ?? []) {
    const matches = ways.at(x, y).map(i => segments[i]).filter(s => toRing(x, y, s.line) <= EPS);
    if (matches.length !== 1 || matches[0].way.kind !== 'road') continue;
    const segment = matches[0], list = crossings.get(segment.way) ?? [];
    list.push({ segment, crossing: { x, y, kind } });
    crossings.set(segment.way, list);
  }
  return (approach: SchoolApproach | null) => {
    if (approach?.access !== 'clear' || !approach.from || !approach.streetPoint) return null;
    const gate = approach.from, street = approach.streetPoint;
    const matches = ways.at(...street).map(i => segments[i]).filter(s => toRing(...street, s.line) <= EPS);
    if (matches.length !== 1) return null;
    const host = matches[0], { way } = host;
    if (!hasPavement(way)) return null;
    const offset = offsetOf(way);
    const side = (p: Point, segment: Segment, n: Point) =>
      (p[0] - segment.line[0]) * n[0] + (p[1] - segment.line[1]) * n[1];
    const sign = Math.sign(side(gate, host, normal(way, host.k)));
    // Intersect each approach with the pavement on its own side of the oriented way.
    const join = (front: Point, centre: Point, segment: Segment): Point | null => {
      const n = normal(segment.way, segment.k), d = Math.abs(side(front, segment, n));
      if (!(d >= segment.way.width / 2 && d > 0)) return null;
      const t = Math.min(1, offsetOf(segment.way) / d);
      const p: Point = [centre[0] + t * (front[0] - centre[0]), centre[1] + t * (front[1] - centre[1])];
      const along = (p[0] - segment.line[0]) * n[1] - (p[1] - segment.line[1]) * n[0];
      const length = Math.hypot(segment.line[2] - segment.line[0], segment.line[3] - segment.line[1]);
      return along >= 0 && along <= length ? p : null;
    };
    const end = join(gate, street, host);
    if (!end) return null;
    const blocked = (a: Point, b: Point, crossed?: Segment) => {
      const path = [...a, ...b];
      // Short segments share the carriageway at their ends. A crossing can pass through
      // those overlapping end caps, up to the first vertex clear of the crossing.
      let first = crossed?.k ?? -1, last = first;
      if (crossed) {
        const p = crossed.way.pts, radius = crossed.way.width / 2;
        while (first > 0 && toRing(p[first], p[first + 1], path) <= radius) first -= 2;
        while (last + 4 < p.length && toRing(p[last + 2], p[last + 3], path) <= radius) last += 2;
      }
      if (buildings.touches(path) || streams.crossesStream(path) ||
          Array.from(shores.around(path)).some(i => overlapsSite(town.water[i], path))) return true;
      for (const i of ways.around(path)) {
        const other = segments[i];
        if (other === crossed) continue;
        const [x, y, u, v] = other.line;
        if (meet(...a, ...b, x, y, u, v)) return true;
        if (crossed && other.way === crossed.way && other.k >= first && other.k <= last) continue;
        const gap = Math.min(toRing(...a, other.line), toRing(...b, other.line), toRing(x, y, path), toRing(u, v, path));
        if (gap <= other.way.width / 2) return true;
      }
      return false;
    };
    // Frontages can coincide with a wall. Test immediately outside it on the way to the pavement.
    const blockedApproach = (front: Point, p: Point) => {
      const d = Math.hypot(p[0] - front[0], p[1] - front[1]);
      return d > EPS && blocked([front[0] + EPS * (p[0] - front[0]) / d, front[1] + EPS * (p[1] - front[1]) / d], p);
    };
    if (blockedApproach(gate, end)) return null;
    const along = (start: Point, origin: Segment, finish: Point, target: Segment, sideSign: number) => {
      const way = origin.way, offset = offsetOf(way);
      const points = [...start];
      let last = start;
      const step = origin.k < target.k ? 2 : -2;
      for (let k = origin.k; k !== target.k; k += step) {
        const n = normal(way, k), m = normal(way, k + step), corner = Math.max(k, k + step);
        const denom = 1 + n[0] * m[0] + n[1] * m[1];
        if (!(denom > EPS)) return null;
        const ox = sideSign * offset * (n[0] + m[0]) / denom, oy = sideSign * offset * (n[1] + m[1]) / denom;
        // A sharp outside turn would leave the reserved pavement at the corner.
        if (Math.hypot(ox, oy) > way.width / 2 + pavementOf(way.cls)) return null;
        const bend: Point = [way.pts[corner] + ox, way.pts[corner + 1] + oy];
        if (blocked(last, bend)) return null;
        points.push(...bend);
        last = bend;
      }
      if (blocked(last, finish)) return null;
      return [...points, ...finish];
    };
    const measure = (points: number[]) => {
      let metres = 0;
      for (let k = 2; k < points.length; k += 2) metres += Math.hypot(points[k] - points[k - 2], points[k + 1] - points[k - 1]);
      return { metres, points };
    };
    // Each destination keeps a checked walk from its pavement point to the gate.
    type Destination = { segment: Segment; side: number; point: Point; tail: number[]; crossing?: Crossing; junction?: Point };
    const acrossTo = (target: Destination): Destination[] => {
      const road = target.segment.way, offset = target.side * offsetOf(road);
      return (crossings.get(road) ?? []).flatMap(({ segment, crossing }) => {
        const [nx, ny] = normal(road, segment.k), { x, y } = crossing;
        const near: Point = [x - offset * nx, y - offset * ny];
        const far: Point = [x + offset * nx, y + offset * ny];
        if (blocked(near, far, segment)) return [];
        const path = along(far, segment, target.point, target.segment, target.side);
        if (!path) return [];
        return [{ segment, side: -target.side, point: near, crossing, junction: target.junction,
          tail: [...near, x, y, ...path, ...target.tail.slice(2)] }];
      });
    };
    const gateEnd: Destination = { segment: host, side: sign, point: end, tail: [...end, ...gate] };
    const schoolEnds = [gateEnd, ...acrossTo(gateEnd)];
    const destinations = new Map<Way, Destination[]>([[way, schoolEnds]]);
    // Meet the two pavement lines inside the corner. Both feet of the perpendiculars
    // must fall on the actual street ends, so extending a short arm cannot invent a turn.
    for (const endIndex of [0, way.pts.length - 2]) {
      const junction: Point = [way.pts[endIndex], way.pts[endIndex + 1]];
      const arms = ways.at(...junction).map(i => segments[i]).filter(s => hasPavement(s.way) &&
        ((s.k === 0 && Math.hypot(s.line[0] - junction[0], s.line[1] - junction[1]) <= EPS) ||
         (s.k + 4 === s.way.pts.length && Math.hypot(s.line[2] - junction[0], s.line[3] - junction[1]) <= EPS)));
      const terminal = arms.find(s => s.way === way && s.k === (endIndex ? endIndex - 2 : 0));
      if (!terminal) continue;
      const n = normal(way, terminal.k);
      for (const arm of arms) {
        if (arm.way === way) continue;
        const m = normal(arm.way, arm.k), det = n[0] * m[1] - n[1] * m[0];
        if (Math.abs(det) < EPS) continue;
        for (const target of schoolEnds) for (const side of [-1, 1]) {
          const a = target.side * offset, b = side * offsetOf(arm.way);
          const corner: Point = [junction[0] + (a * m[1] - b * n[1]) / det, junction[1] + (b * n[0] - a * m[0]) / det];
          const homeEnd = cornerSegment(arm, junction, corner, Math.abs(b));
          const schoolEnd = cornerSegment(terminal, junction, corner, offset);
          if (!homeEnd || !schoolEnd) continue;
          const path = along(corner, schoolEnd, target.point, target.segment, target.side);
          if (!path) continue;
          const turn = { segment: homeEnd, side, point: corner, junction, crossing: target.crossing,
            tail: [...path, ...target.tail.slice(2)] };
          const list = destinations.get(arm.way) ?? [];
          list.push(turn);
          if (!turn.crossing) list.push(...acrossTo(turn));
          destinations.set(arm.way, list);
        }
      }
    }
    return (front: Point, centre: Point): PavementWalk | null => {
      const origins = ways.at(...centre).map(i => segments[i]).filter(s => destinations.has(s.way) && toRing(...centre, s.line) <= EPS);
      if (origins.length !== 1) return null;
      const origin = origins[0], start = join(front, centre, origin);
      if (!start || blockedApproach(front, start)) return null;
      const homeSign = Math.sign(side(front, origin, normal(origin.way, origin.k)));
      let best: PavementWalk | null = null;
      for (const target of destinations.get(origin.way) ?? []) {
        if (target.side !== homeSign) continue;
        const path = along(start, origin, target.point, target.segment, homeSign);
        if (!path) continue;
        const walk = measure([...front, ...path, ...target.tail.slice(2)]);
        if (!best || walk.metres < best.metres) best = { ...walk, crossing: target.crossing, junction: target.junction };
      }
      return best;
    };
  };
}
