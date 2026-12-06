import { RESIDENTIAL } from '../src/image-amenities';
import { Coverage, homesCell, type Catchment, type Homes } from '../src/image-siting';
import type { lotAccess } from './lot-access';
import type { PavementWalk, schoolPavements } from './school-pavements';
import type { StreetDistances } from './street-distances';
import type { SchoolApproach, Tagged } from '../src/tiles';

type Point = [number, number];
type Residence = { position: Point; frontage: Point; streetPoint: Point | null; lotAccess?: string };
type Credit = { centre: Point; homes: number; residence: Residence | null };

/** Replay the realised allocations and find a representative built residence in each credited cell. */
export function schoolHomeCells(h: Homes, allocations: Catchment[], tags: readonly Tagged[], connectLot?: ReturnType<typeof lotAccess>) {
  const middle = (cell: number): Point => [h.x0 + (cell % h.W + 0.5) * h.cell, h.y0 + (Math.floor(cell / h.W) + 0.5) * h.cell];
  const residences = new Map<number, { distance: number; tag: Tagged }>();
  for (const tag of tags) {
    if (!tag.homeFront || !RESIDENTIAL.has(tag.building ?? '')) continue;
    const cell = homesCell(h, tag.x, tag.y);
    if (cell < 0 || !h.view[cell] || !h.homes[cell]) continue;
    const [x, y] = middle(cell);
    const distance = Math.hypot(x - tag.x, y - tag.y);
    if (distance < (residences.get(cell)?.distance ?? Infinity))
      residences.set(cell, { distance, tag });
  }
  const matched = new Map<number, Residence>();
  const residenceAt = (cell: number) => {
    const existing = matched.get(cell);
    if (existing) return existing;
    const tag = residences.get(cell)?.tag;
    if (!tag?.homeFront) return null;
    const residence: Residence = { position: [tag.x, tag.y], frontage: tag.homeFront, streetPoint: tag.homeStreetPoint ?? null };
    if (!residence.streetPoint && tag.homeFrontNormal && connectLot) {
      const access = connectLot(tag.homeFront, tag.homeFrontNormal);
      residence.streetPoint = access.point;
      residence.lotAccess = access.reason ?? 'connected';
    }
    matched.set(cell, residence);
    return residence;
  };
  const cover = new Coverage(h, true);
  return new Map(allocations.map(a => {
    const cells: Credit[] = [];
    let withFrontage = 0, withoutFrontage = 0;
    if (a.homes > 0) cover.serve(...a.site, a.radius ?? Infinity, a.capacity ?? Infinity, (cell, homes) => {
      const residence = residenceAt(cell);
      cells.push({ centre: middle(cell), homes, residence });
      if (residence) withFrontage += homes;
      else withoutFrontage += homes;
    });
    return [a.site.join(','), { cells, withFrontage, withoutFrontage }];
  }));
}

/** Centreline distance for each sampled home with known street access, and the longest measured trace. */
export function schoolStreetLegs(network: StreetDistances, approach: SchoolApproach | null, cells: Credit[], radius: number | null,
    walk?: ReturnType<ReturnType<typeof schoolPavements>>) {
  const checked = approach?.access === 'clear';
  const route = checked && approach.streetPoint ? network.towards(approach.streetPoint) : null;
  const schoolStatus = !checked ? 'no checked school approach' : route ? 'matched' : 'unmatched school street point';
  let measuredHomes = 0, beyondRadiusHomes = 0, unresolvedHomes = 0;
  let longest: { cell: Point; metres: number; points: number[] } | null = null;
  let traceLongest: (() => number[]) | undefined;
  let pavementHomes = 0, crossingHomes = 0, turningHomes = 0, turningAndCrossingHomes = 0;
  let longestWalk: (PavementWalk & { cell: Point }) | null = null;
  const legs: (Credit & { streetMetres: number | null; pavementMetres: number | null; crossing?: PavementWalk['crossing']; junction?: Point; reason?: string })[] = [];
  for (const c of cells) {
    const street = c.residence?.streetPoint;
    const path = street && c.residence && walk ? walk(c.residence.frontage, street) : null;
    if (path) {
      pavementHomes += c.homes;
      if (path.junction) turningHomes += c.homes;
      if (path.crossing) crossingHomes += c.homes;
      if (path.junction && path.crossing) turningAndCrossingHomes += c.homes;
      if (!longestWalk || path.metres > longestWalk.metres) longestWalk = { cell: c.centre, ...path };
    }
    const pavement = { pavementMetres: path?.metres ?? null, ...(path?.junction && { junction: path.junction }), ...(path?.crossing && { crossing: path.crossing }) };
    const leg = street && route ? route(street) : null;
    if (leg?.metres === undefined) {
      unresolvedHomes += c.homes;
      const reason = !c.residence ? 'no matched residence' : !street ? (c.residence.lotAccess ?? 'no home street point') : leg?.reason ?? schoolStatus;
      legs.push({ ...c, ...pavement, streetMetres: null, reason });
      continue;
    }
    measuredHomes += c.homes;
    if (radius !== null && leg.metres > radius) beyondRadiusHomes += c.homes;
    if (!longest || leg.metres > longest.metres) {
      longest = { cell: c.centre, metres: leg.metres, points: [] };
      traceLongest = leg.trace;
    }
    legs.push({ ...c, ...pavement, streetMetres: leg.metres });
  }
  // Build the diagnostic polyline once, after all distances are known.
  if (longest && traceLongest) longest.points = traceLongest();
  return { cells: legs, pavement: { measuredHomes: pavementHomes, crossingHomes, turningHomes, turningAndCrossingHomes, longest: longestWalk }, streets: { schoolStatus, measuredHomes, beyondRadiusHomes, unresolvedHomes, longest } };
}
