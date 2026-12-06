import { Index } from '../src/image-check';
import { Heap, type Graph } from '../src/image-streets';

type Point = [number, number];
type Segment = { a: number; b: number; length: number };
type Hit = { segment: Segment; along: number; vertex: number | null };
const EPS = 1e-6;

/** Street centreline distances from interior points, joining streets only at the graph's junctions. */
export class StreetDistances {
  private points: Point[] = [];
  private adj: Segment[][] = [];
  private segments: Segment[] = [];
  private index = new Index();

  constructor(graph: Graph) {
    const vertex = (x: number, y: number) => {
      this.adj.push([]);
      return this.points.push([x, y]) - 1;
    };
    for (let k = 0; k < graph.nodes.length; k += 2) vertex(graph.nodes[k], graph.nodes[k + 1]);
    for (const edge of graph.edges) {
      let a = edge.a;
      for (let k = 2; k < edge.pts.length; k += 2) {
        const b = k + 2 === edge.pts.length ? edge.b : vertex(edge.pts[k], edge.pts[k + 1]);
        const [x, y] = this.points[a], [u, v] = this.points[b];
        const segment = { a, b, length: Math.hypot(u - x, v - y) };
        this.adj[a].push(segment);
        this.adj[b].push(segment);
        if (segment.length) this.index.add(this.segments.push(segment) - 1, [x, y, u, v], EPS);
        a = b;
      }
    }
  }

  /** Match a recorded point exactly enough for floating-point projection. An unjoined intersection is ambiguous. */
  private locate([x, y]: Point): Hit | null {
    let hit: Hit | null = null;
    for (const k of this.index.at(x, y)) {
      const segment = this.segments[k], { a, b, length } = segment;
      const [ax, ay] = this.points[a], [bx, by] = this.points[b];
      const dx = (bx - ax) / length, dy = (by - ay) / length;
      const along = Math.max(0, Math.min(length, (x - ax) * dx + (y - ay) * dy));
      if (Math.hypot(x - ax - dx * along, y - ay - dy * along) > EPS) continue;
      const vertex = along < EPS ? a : length - along < EPS ? b : null;
      if (hit && (vertex === null || vertex !== hit.vertex)) return null;
      hit = { segment, along, vertex };
    }
    return hit;
  }

  /** One shortest-path search towards the school, reused by every credited home in its catchment. */
  towards(school: Point) {
    const end = this.locate(school);
    if (!end) return null;
    const dist = new Float64Array(this.points.length).fill(Infinity);
    const next = new Int32Array(this.points.length).fill(-1);
    const heap = new Heap();
    const visit = (v: number, d: number, following: number) => {
      if (d >= dist[v]) return;
      dist[v] = d;
      next[v] = following;
      heap.push(d, v);
    };
    visit(end.segment.a, end.along, -1);
    visit(end.segment.b, end.segment.length - end.along, -1);
    while (heap.size) {
      const [d, v] = heap.pop();
      if (d !== dist[v]) continue;
      for (const s of this.adj[v]) visit(s.a === v ? s.b : s.a, d + s.length, v);
    }
    return (home: Point) => {
      const start = this.locate(home);
      if (!start) return { reason: 'unmatched home street point' } as const;
      const { a, b, length } = start.segment;
      const viaA = start.along + dist[a], viaB = length - start.along + dist[b];
      const direct = start.segment === end.segment ? Math.abs(start.along - end.along) : Infinity;
      const metres = Math.min(viaA, viaB, direct);
      if (!Number.isFinite(metres)) return { reason: 'disconnected streets' } as const;
      const trace = () => {
        const pts = [...home];
        const append = ([x, y]: Point) => {
          if (x !== pts[pts.length - 2] || y !== pts[pts.length - 1]) pts.push(x, y);
        };
        if (metres !== direct) for (let v = viaA <= viaB ? a : b; v !== -1; v = next[v]) append(this.points[v]);
        append(school);
        return pts;
      };
      return { metres, trace } as const;
    };
  }
}
