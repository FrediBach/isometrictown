import { toRing } from '../src/geo';
import { pavementOf } from '../src/image-blocks';
import { Footprints, Ground, Index, meet, overlapsSite } from '../src/image-check';
import { empty, type SchoolApproach, type Town, type Way } from '../src/tiles';

type Point = [number, number];
type Segment = { line: number[]; way: Way; k: number };
const EPS = 1e-6;

/** Trace direct walks on the same pavement between fitted frontages and checked school gates. */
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
  return (approach: SchoolApproach | null) => {
    if (approach?.access !== 'clear' || !approach.from || !approach.streetPoint) return null;
    const gate = approach.from, street = approach.streetPoint;
    const matches = ways.at(...street).map(i => segments[i]).filter(s => toRing(...street, s.line) <= EPS);
    if (matches.length !== 1) return null;
    const host = matches[0], { way } = host;
    if (way.kind !== 'road' || way.unpaved || way.service || way.sub === 'pedestrian' ||
        way.cls === 'track' || way.cls === 'motorway' || way.cls === 'trunk') return null;
    const offset = way.width / 2 + pavementOf(way.cls) / 2;
    const normal = (k: number): Point => {
      const dx = way.pts[k + 2] - way.pts[k], dy = way.pts[k + 3] - way.pts[k + 1];
      const length = Math.hypot(dx, dy);
      return [-dy / length, dx / length];
    };
    const side = (p: Point, segment: Segment, n: Point) =>
      (p[0] - segment.line[0]) * n[0] + (p[1] - segment.line[1]) * n[1];
    const sign = Math.sign(side(gate, host, normal(host.k)));
    // Intersect each approach with the pavement on the gate's side of the oriented way.
    const join = (front: Point, centre: Point, segment: Segment): Point | null => {
      const n = normal(segment.k), d = sign * side(front, segment, n);
      if (!(d >= way.width / 2 && d > 0)) return null;
      const t = Math.min(1, offset / d);
      const p: Point = [centre[0] + t * (front[0] - centre[0]), centre[1] + t * (front[1] - centre[1])];
      const along = (p[0] - segment.line[0]) * n[1] - (p[1] - segment.line[1]) * n[0];
      const length = Math.hypot(segment.line[2] - segment.line[0], segment.line[3] - segment.line[1]);
      return along >= 0 && along <= length ? p : null;
    };
    const end = join(gate, street, host);
    if (!end) return null;
    const blocked = (a: Point, b: Point) => {
      const path = [...a, ...b];
      if (buildings.touches(path) || streams.crossesStream(path) ||
          Array.from(shores.around(path)).some(i => overlapsSite(town.water[i], path))) return true;
      for (const i of ways.around(path)) {
        const other = segments[i];
        const [x, y, u, v] = other.line;
        const gap = Math.min(toRing(...a, other.line), toRing(...b, other.line), toRing(x, y, path), toRing(u, v, path));
        if (gap <= other.way.width / 2 || meet(...a, ...b, x, y, u, v)) return true;
      }
      return false;
    };
    // Frontages can coincide with a wall. Test immediately outside it on the way to the pavement.
    const blockedApproach = (front: Point, p: Point) => {
      const d = Math.hypot(p[0] - front[0], p[1] - front[1]);
      return d > EPS && blocked([front[0] + EPS * (p[0] - front[0]) / d, front[1] + EPS * (p[1] - front[1]) / d], p);
    };
    if (blockedApproach(gate, end)) return null;
    return (front: Point, centre: Point) => {
      const origins = ways.at(...centre).map(i => segments[i]).filter(s => s.way === way && toRing(...centre, s.line) <= EPS);
      if (origins.length !== 1) return null;
      const origin = origins[0], start = join(front, centre, origin);
      if (!start || blockedApproach(front, start)) return null;
      const points = [...front, ...start];
      let last = start;
      const step = origin.k < host.k ? 2 : -2;
      for (let k = origin.k; k !== host.k; k += step) {
        const n = normal(k), m = normal(k + step), corner = Math.max(k, k + step);
        const denom = 1 + n[0] * m[0] + n[1] * m[1];
        if (!(denom > EPS)) return null;
        const ox = sign * offset * (n[0] + m[0]) / denom, oy = sign * offset * (n[1] + m[1]) / denom;
        // A sharp outside turn would leave the reserved pavement at the corner.
        if (Math.hypot(ox, oy) > way.width / 2 + pavementOf(way.cls)) return null;
        const bend: Point = [way.pts[corner] + ox, way.pts[corner + 1] + oy];
        if (blocked(last, bend)) return null;
        points.push(...bend);
        last = bend;
      }
      if (blocked(last, end)) return null;
      points.push(...end, ...gate);
      let metres = 0;
      for (let k = 2; k < points.length; k += 2) metres += Math.hypot(points[k] - points[k - 2], points[k + 1] - points[k - 1]);
      return { metres, points };
    };
  };
}
