import { RESIDENTIAL } from '../src/image-amenities';
import { Coverage, homesCell, type Catchment, type Homes } from '../src/image-siting';
import type { Tagged } from '../src/tiles';

type Point = [number, number];
type Residence = { position: Point; frontage: Point; streetPoint: Point | null };
type Credit = { centre: Point; homes: number; residence: Residence | null };

/** Replay the realised allocations and find a representative built residence in each credited cell. */
export function schoolHomeCells(h: Homes, allocations: Catchment[], tags: readonly Tagged[]) {
  const middle = (cell: number): Point => [h.x0 + (cell % h.W + 0.5) * h.cell, h.y0 + (Math.floor(cell / h.W) + 0.5) * h.cell];
  const residences = new Map<number, { distance: number; residence: Residence }>();
  for (const tag of tags) {
    if (!tag.homeFront || !RESIDENTIAL.has(tag.building ?? '')) continue;
    const cell = homesCell(h, tag.x, tag.y);
    if (cell < 0 || !h.view[cell] || !h.homes[cell]) continue;
    const [x, y] = middle(cell);
    const distance = Math.hypot(x - tag.x, y - tag.y);
    if (distance < (residences.get(cell)?.distance ?? Infinity))
      residences.set(cell, { distance, residence: { position: [tag.x, tag.y], frontage: tag.homeFront, streetPoint: tag.homeStreetPoint ?? null } });
  }
  const cover = new Coverage(h, true);
  return new Map(allocations.map(a => {
    const cells: Credit[] = [];
    let withFrontage = 0, withoutFrontage = 0;
    if (a.homes > 0) cover.serve(...a.site, a.radius ?? Infinity, a.capacity ?? Infinity, (cell, homes) => {
      const residence = residences.get(cell)?.residence ?? null;
      cells.push({ centre: middle(cell), homes, residence });
      if (residence) withFrontage += homes;
      else withoutFrontage += homes;
    });
    return [a.site.join(','), { cells, withFrontage, withoutFrontage }];
  }));
}
