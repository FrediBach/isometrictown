import { pavementOf } from '../src/image-blocks';
import { Footprints, Ground, Index, overlapsSite } from '../src/image-check';
import { firstGroundWay } from '../src/image-junctions';
import { empty, type Town } from '../src/tiles';

type Point = [number, number];
type LotAccess = { point: Point | null; reason?: string };

/** Connect a fitted block frontage across its own verge to a ground-level street in the finished town. */
export function lotAccess(town: Town) {
  const roads = new Index(), shores = new Index(), footprints = new Footprints();
  // Block faces simplify their street centrelines to within one metre before insetting the rim.
  const tolerance = 1;
  let reach = 0;
  town.ways.forEach((w, i) => {
    if (w.bridge || w.kind === 'path' || (w.kind === 'rail' && w.streetTram)) return;
    if (w.kind === 'road') reach = Math.max(reach, w.width / 2 + pavementOf(w.cls) + tolerance);
    for (let k = 0; k + 3 < w.pts.length; k += 2) roads.add(i, w.pts.slice(k, k + 4));
  });
  town.water.forEach((shape, i) => shores.add(i, shape[0].pts));
  for (const b of town.buildings) footprints.add(b.shape[0].pts);
  const banks = new Ground({ ...empty(), streams: town.streams });
  return ([x, y]: Point, [nx, ny]: Point): LotAccess => {
    const ray = [x, y, x + reach * nx, y + reach * ny];
    const ways = Array.from(roads.around(ray), i => town.ways[i]);
    const hit = firstGroundWay(ways, x, y, nx, ny, reach);
    if (!hit) return { point: null, reason: 'no facing street' };
    if (hit.way.kind === 'rail') return { point: null, reason: 'railway across frontage' };
    const p = hit.way.pts, k = hit.segment;
    if (Math.abs(nx * (p[k + 3] - p[k + 1]) - ny * (p[k + 2] - p[k])) < 1e-9)
      return { point: null, reason: 'street runs along approach' };
    if (hit.distance > hit.way.width / 2 + pavementOf(hit.way.cls) + tolerance)
      return { point: null, reason: 'street beyond verge' };
    const point: Point = [x + nx * hit.distance, y + ny * hit.distance];
    // A row house may stand flush with the lot boundary. Start just beyond its own wall.
    const line = [x + nx * 1e-6, y + ny * 1e-6, ...point];
    if (footprints.touches(line)) return { point: null, reason: 'building across frontage' };
    if (banks.crossesStream(line) || Array.from(shores.around(line)).some(i => overlapsSite(town.water[i], line)))
      return { point: null, reason: 'water across frontage' };
    return { point };
  };
}
