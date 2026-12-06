/**
 * Where image towns work outside their shops (§17 of docs/plans/image-auto-placement.md): farmsteads
 * out among the fields, barns behind the houses of farm villages, and chimney stacks over the works.
 * Pins put farms and chimneys up near where they point; the town's own follow the land, the style and
 * the picture, and Amenities sets how many.
 */
import { ringArea, toRing } from './geo';
import { apart, leftOut } from './image-amenities';
import { centre, Footprints, inShape } from './image-check';
import { MAX_BUILDINGS, type BuildContext } from './image-buildings';
import { pinReach, pinsAt } from './image-pins';
import { toneAt } from './image-read';
import { choose, settlementAt, settlementNear } from './image-siting';
import { labelAt } from './image-zones';
import { LABELS } from './image-tone';
import { corners } from './shape';
import { walk } from './streets';
import type { StyleId } from './styles';
import type { Town, Way } from './tiles';

type WorksContext = Pick<BuildContext, 'box' | 'vary' | 'ground' | 'laid' | 'z' | 'pins' | 'set' | 'cam' | 'target' | 'style' | 'homes' | 'amenity' | 'fit'>;

/**
 * Hectares of open farmland and meadow per farmstead, by style: about as many farms work the land
 * everywhere, a few more on the small holdings of the Low Countries and the Alps and far fewer on the
 * vast ones of Australia and the dry countries. Hand estimates until the amenity lab learns them.
 */
const FARM_HA: Partial<Record<StyleId, number>> = {
  dutch: 35, alpine: 40, british: 55, nordic: 60, eastAsian: 60, central: 65, french: 70, eastern: 80, mediterranean: 90, tropical: 100, american: 110, antipodean: 300, arid: 400,
};
const FARM_HA_DEFAULT = 80;
/**
 * Styles whose farmers live in the village. Image villages have no farmyards among their houses, so
 * these styles' farms stand in a belt of barns round the village's edge, as Scheunenviertel and the
 * farmsteads moved out of the village do, and only a few out in the fields.
 */
const NUCLEATED = new Set<StyleId>(['central', 'eastern', 'mediterranean', 'french', 'arid', 'eastAsian', 'tropical']);
/** How far from a village's built land its belt of barns reaches, and how far a dispersed style's farms keep off it, m. */
const VILLAGE_FARMS = 300;
const OWN_LAND = 200;
/** How close farms in a village's belt stand, m. */
const BELT_SPACING = 90;
/** Barn, and the yard round it, m. */
const BARN: [number, number] = [24, 12];
const YARD: [number, number] = [29, 26];
const BARN_HEIGHT = 7;
/** Farmsteads out in the fields stand at least this share of the side of the land each works apart, and never closer than this, m. */
const FARM_SPACING = 0.6;
const FARM_LEAST = 220;

/** An independent farmyard and the frontage used to place it, in local metres. */
export type FarmPlacement = {
  pinId: string | null; centre: [number, number]; fieldIndex: number; laneIndex: number; yard: number[]; barn: number[];
  /** From the edge of the selected lane to the facing edge of the yard. The planner leaves this gap open. */
  gap: number[];
};

/** The independent farms the planner fitted and the requests left over after trying the available frontages. */
export type FarmSurvey = {
  placed: FarmPlacement[];
  omittedPins: { pinId: string; reason: string }[];
  unmetTownFarms: number;
};

/**
 * The farm a road or track can serve at a point along it: a barn in its yard to one side, then the
 * other, then further back, wherever `keep` allows.
 */
function farmBeside(town: Town, c: WorksContext, fields: Town['cover'], w: Way, mx: number, my: number, ux: number, uy: number, side: number, pinId: string | null, keep: (x: number, y: number) => boolean = () => true): FarmPlacement | null {
  const { box, ground, laid, z } = c;
  const back = w.width / 2 + 22 + 10 * c.vary(mx, my, 14754);
  // A wider verge or another building may leave the first clear field farther from the road.
  for (const offset of [back * side, -back * side, (back + 24) * side, -(back + 24) * side]) {
    const x = mx - uy * offset, y = my + ux * offset;
    if (x < box[0] || y < box[1] || x > box[2] || y > box[3] || !keep(x, y)) continue;
    const label = labelAt(z, x, y);
    if (label !== 'field' && label !== 'meadow') continue;
    const site = { cx: x, cy: y, ux, uy };
    const yard = corners({ ...site, L: YARD[0], w: YARD[1] });
    const reach = Math.hypot(YARD[0] / 2, YARD[1] / 2);
    if (ground.front(x, y) < reach || !ground.clear(yard) || laid.touches(yard)) continue;
    if (c.cam && c.cam.panelAtGround(x, y) < 0) continue;
    const field = fields.find(a => inShape(a.shape, x, y) && a.shape.every(r => toRing(x, y, r.pts) > reach));
    if (!field) continue;
    const pts = corners({ ...site, L: BARN[0], w: BARN[1] });
    town.buildings.push({ shape: [{ pts, seam: new Uint8Array(4) }], h: BARN_HEIGHT, min: 0 });
    town.tagged.push({ x, y, building: 'barn', roof: 'gabled', from: 'image' });
    town.landuse.push({ cls: 'farmyard', shape: [{ pts: yard, seam: new Uint8Array(4) }] });
    const nx = -uy * Math.sign(offset), ny = ux * Math.sign(offset);
    laid.add(yard);
    return { pinId, centre: [x, y], fieldIndex: town.cover.indexOf(field), laneIndex: town.ways.indexOf(w), yard, barn: pts,
      gap: [mx + nx * w.width / 2, my + ny * w.width / 2, x - nx * YARD[1] / 2, y - ny * YARD[1] / 2] };
  }
  return null;
}

/** Roads and tracks a farm can stand beside. */
const farmAccess = (w: Way) => !w.bridge && !w.service && (w.cls === 'track' || w.kind === 'road');

/**
 * Farmsteads among the fields, beside roads and farm tracks: the pinned ones first, each beside the
 * road or track nearest its pin, then the town's own, as many as the style's farms hold its open land
 * (`FARM_HA`), times Amenities, spread over it and leaning to the edge of the village in the styles
 * whose farmers live there. Records the fitted yards and unmet requests.
 */
export function farmsteads(town: Town, c: WorksContext): FarmSurvey {
  const survey: FarmSurvey = { placed: [], omittedPins: [], unmetTownFarms: 0 };
  const fields = town.cover.filter(a => a.cls === 'farmland' || a.cls === 'meadow');

  const farms = survey.placed;
  const reach = pinReach(c.set.scale);
  for (const p of pinsAt(c.pins, 'build')) {
    if (p.kind !== 'farm') continue;
    if (!fields.length || town.buildings.length >= MAX_BUILDINGS) {
      survey.omittedPins.push({ pinId: p.id, reason: fields.length ? 'building limit reached' : 'no farmland or meadow' });
      continue;
    }
    const spots: [number, Way, number, number, number, number][] = [];
    for (const w of town.ways) {
      if (!farmAccess(w)) continue;
      walk(w.pts, 3, 6, 3, (mx, my, ux, uy) => {
        if (Math.hypot(mx - p.x, my - p.y) < reach + 40) spots.push([Math.hypot(mx - p.x, my - p.y), w, mx, my, ux, uy]);
      });
    }
    spots.sort((a, b) => a[0] - b[0]);
    const before = farms.length;
    for (const [, w, mx, my, ux, uy] of spots.slice(0, 80)) {
      // The side the pin is on first.
      const side = (p.x - mx) * -uy + (p.y - my) * ux >= 0 ? 1 : -1;
      const at = farmBeside(town, c, fields, w, mx, my, ux, uy, side, p.id, (x, y) => Math.hypot(x - p.x, y - p.y) <= reach);
      if (!at) continue;
      farms.push(at);
      break;
    }
    if (farms.length === before) survey.omittedPins.push({ pinId: p.id,
      reason: spots.length ? 'no fitting yard on the sampled frontages' : 'no eligible frontage in reach' });
  }
  if (!fields.length) return survey;

  // The town's own: how much open land shows, and how many farms the style keeps on it.
  const { z, homes: h, cam } = c;
  const amount = c.amenity ?? (() => 1);
  const open = [LABELS.indexOf('field'), LABELS.indexOf('meadow')];
  let ha = 0;
  for (let j = 0; j < z.H; j++)
    for (let i = 0; i < z.W; i++) {
      if (!open.includes(z.label[j * z.W + i])) continue;
      const x = z.x0 + (i + 0.5) * z.cell, y = z.y0 + (j + 0.5) * z.cell;
      if (cam.panelAtGround(x, y) >= 0) ha += (z.cell * z.cell) / 10000 * amount(x, y);
    }
  const per = FARM_HA[c.style.id] ?? FARM_HA_DEFAULT;
  const expected = ha / per;
  const wanted = Math.floor(expected) + (c.vary(0, 0, 14240) < expected % 1 ? 1 : 0) - farms.length;
  if (wanted <= 0) return survey;
  const nucleated = NUCLEATED.has(c.style.id);
  const spacing = Math.max(FARM_LEAST, FARM_SPACING * Math.sqrt(per * 10000));
  const dark = (x: number, y: number) => {
    const t = toneAt(c.target, cam.sx(x, y), cam.sy(x, y, 0));
    return t === null ? 0 : (c.fit?.weight(x, y) ?? c.set.likeness) * (0.5 - t);
  };
  type Spot = { w: Way; x: number; y: number; ux: number; uy: number; belt: boolean; v: number };
  const spots: Spot[] = [];
  for (const w of town.ways) {
    if (!farmAccess(w)) continue;
    walk(w.pts, 8, 60, 6, (x, y, ux, uy) => {
      if (cam.panelAtGround(x, y) < 0) return;
      // Only where there is farmland or meadow beside the way.
      if (![-40, 40].some((o) => {
        const label = labelAt(z, x - uy * o, y + ux * o);
        return label === 'field' || label === 'meadow';
      })) return;
      const village = h ? settlementNear(h, x, y, VILLAGE_FARMS) : undefined;
      const belt = nucleated && !!village && village.rank >= 1;
      // Nucleated styles keep their farms round the village; dispersed ones out on their own land.
      const lean = belt ? 1.2 : !nucleated && h && settlementNear(h, x, y, OWN_LAND) ? -0.8 : 0;
      spots.push({ w, x, y, ux, uy, belt, v: 1 + lean + 0.5 * c.vary(x, y, 14241) + dark(x, y) });
    });
  }
  let tries = 4 * wanted + 8;
  const placed = choose(spots, ({ x, y, belt, v }) => {
    const f = amount(x, y), gap = apart(belt ? BELT_SPACING : spacing, Math.max(1, f));
    return f <= 0 || farms.some(({ centre: [a, b] }) => Math.hypot(a - x, b - y) < gap) ? -Infinity : v;
  }, ({ w, x, y, ux, uy }) => {
    if (tries-- <= 0 || town.buildings.length >= MAX_BUILDINGS) return false;
    const at = farmBeside(town, c, fields, w, x, y, ux, uy, c.vary(x, y, 14753) < 0.5 ? -1 : 1, null);
    if (!at) return false;
    farms.push(at);
    return true;
  }, -Infinity, wanted);
  survey.unmetTownFarms = wanted - placed;
  return survey;
}

/**
 * The share of village street sides whose houses are farmhouses with a barn behind, by style: the
 * farmyards of the nucleated villages of central and eastern Europe, France and the Mediterranean,
 * where farmers live in the village. Hand estimates until the amenity lab learns them.
 */
const VILLAGE_BARNS: Partial<Record<StyleId, number>> = { eastern: 0.45, central: 0.4, french: 0.3, mediterranean: 0.25, arid: 0.25, eastAsian: 0.25, tropical: 0.2, alpine: 0.1, british: 0.05, dutch: 0.05, nordic: 0.05 };
/** A village barn: its length along the street at most and its depth, m, and how far behind the house it stands. */
const VILLAGE_BARN: [length: [number, number], depth: [number, number], yard: number] = [[10, 20], [8, 11], 6];
/** Homes in the village fabric that farmers lived in. */
const FARMHOUSES = new Set(['terrace', 'house']);

/**
 * Barns in the yards of farm villages (§17.1 of docs/plans/image-auto-placement.md): behind the houses
 * of villages, across the back of each yard, at the style's share of street sides (`VILLAGE_BARNS`),
 * half that in small towns and none in larger ones, times Amenities. A street side decides for all its
 * houses, so their barns make a range behind them, as in real street and green villages.
 */
export function villageBarns(town: Town, c: Pick<WorksContext, 'vary' | 'ground' | 'laid' | 'style' | 'homes' | 'amenity'>): void {
  const share = VILLAGE_BARNS[c.style.id] ?? 0;
  if (!share || !c.homes) return;
  const [[l0, l1], [d0, d1], yard] = VILLAGE_BARN;
  const pools = new Footprints();
  for (const p of town.pools) pools.add(p[0].pts);
  const n = town.buildings.length;
  for (let i = 0; i < n && town.buildings.length < MAX_BUILDINGS; i++) {
    const b = town.buildings[i], t = town.tagged[i];
    if (!t || b.context || !t.building || !FARMHOUSES.has(t.building)) continue;
    const pts = b.shape[0].pts;
    const [cx, cy] = centre(pts);
    const s = settlementAt(c.homes, cx, cy);
    if (!s || s.rank > 2) continue;
    // The street the house faces, the point on it nearest, and which side of it the house is.
    const w = c.ground.frontage(cx, cy, 25);
    if (!w || w.kind !== 'road') continue;
    const near = nearestOn(w.pts, cx, cy);
    if (!near) continue;
    const [px, py, ux, uy] = near;
    const side = (cx - px) * -uy + (cy - py) * ux >= 0 ? 1 : -1;
    const odds = Math.min(1, share * (s.rank === 2 ? 0.5 : 1) * (c.amenity?.(cx, cy) ?? 1));
    if (leftOut(c.vary(w.pts[0], w.pts[1], 14270 + (side > 0 ? 0 : 1)), odds)) continue;
    const vx = -uy * side, vy = ux * side;
    // How far back the house reaches from the street, and its frontage along it.
    let back = 0, a0 = Infinity, a1 = -Infinity;
    for (let k = 0; k < pts.length; k += 2) {
      back = Math.max(back, (pts[k] - px) * vx + (pts[k + 1] - py) * vy);
      const a = (pts[k] - px) * ux + (pts[k + 1] - py) * uy;
      [a0, a1] = [Math.min(a0, a), Math.max(a1, a)];
    }
    const bl = Math.max(l0, Math.min(l1, a1 - a0)), bd = d0 + (d1 - d0) * c.vary(cx, cy, 14272);
    const am = (a0 + a1) / 2 - bl / 2, from = back + yard;
    const at = (a: number, d: number) => [px + ux * a + vx * d, py + uy * a + vy * d];
    const ring = ccw([...at(am, from), ...at(am + bl, from), ...at(am + bl, from + bd), ...at(am, from + bd)]);
    if (c.laid.touches(ring) || pools.touches(ring) || !c.ground.clear(ring)) continue;
    const [mx, my] = centre(ring);
    town.buildings.push({ shape: [{ pts: ring, seam: new Uint8Array(4) }], h: 6 + 2 * c.vary(mx, my, 14275), min: 0 });
    town.tagged.push({ x: mx, y: my, building: 'farm_auxiliary', roof: 'gabled', from: 'image' });
    c.laid.add(ring);
  }
}

/** The point on a polyline nearest a point, with the unit direction of its segment there. */
function nearestOn(p: number[], x: number, y: number): [number, number, number, number] | null {
  let best: [number, number, number, number] | null = null, bd = Infinity;
  for (let k = 2; k < p.length; k += 2) {
    const ax = p[k - 2], ay = p[k - 1], dx = p[k] - ax, dy = p[k + 1] - ay, len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (len * len)));
    const qx = ax + dx * t, qy = ay + dy * t, d = Math.hypot(qx - x, qy - y);
    if (d < bd) [best, bd] = [[qx, qy, dx / len, dy / len], d];
  }
  return best;
}

/**
 * The share of large works halls with a chimney stack, by style: most in the old industrial
 * countries, few where industry came late or runs on electricity. Hand estimates.
 */
const STACK_SHARE: Partial<Record<StyleId, number>> = { british: 0.35, eastern: 0.35, central: 0.3, nordic: 0.25, french: 0.25, eastAsian: 0.25, dutch: 0.2, american: 0.2, alpine: 0.15, mediterranean: 0.15, antipodean: 0.12, arid: 0.1, tropical: 0.1 };
const STACK_DEFAULT = 0.22;
/** The smallest hall the town gives a stack, and the smallest a pin can, m². */
const STACK_HALL = 1500;
const STACK_PINNED = 400;
const HALLS = new Set(['industrial', 'warehouse']);

/**
 * Chimney stacks on works halls (`Building.stack`, which the renderer's `chimneys()` follows): the
 * pinned ones on the hall nearest each pin, then the style's share of the large halls, times
 * Amenities. Every other hall is marked to have none. Records the fitted yards and unmet requests.
 */
export function chimneyStacks(town: Town, c: Pick<WorksContext, 'pins' | 'set' | 'vary' | 'style' | 'amenity'>): string[] {
  const made: string[] = [];
  const halls: { i: number; x: number; y: number; area: number }[] = [];
  town.tagged.forEach((t, i) => {
    const b = town.buildings[i];
    if (!b || b.context || !t.building || !HALLS.has(t.building)) return;
    const [x, y] = centre(b.shape[0].pts);
    halls.push({ i, x, y, area: Math.abs(ringArea(b.shape[0].pts)) });
  });
  const reach = pinReach(c.set.scale);
  for (const p of pinsAt(c.pins, 'build')) {
    if (p.kind !== 'chimney') continue;
    let best: (typeof halls)[number] | undefined, bd = reach;
    for (const hall of halls) {
      const d = Math.hypot(hall.x - p.x, hall.y - p.y);
      if (d < bd && hall.area >= STACK_PINNED && town.buildings[hall.i].stack === undefined) [best, bd] = [hall, d];
    }
    if (!best) continue;
    town.buildings[best.i].stack = true;
    made.push(p.id);
  }
  const share = STACK_SHARE[c.style.id] ?? STACK_DEFAULT;
  const amount = c.amenity ?? (() => 1);
  for (const { i, x, y, area } of halls) {
    const b = town.buildings[i];
    if (b.stack !== undefined) continue;
    b.stack = area >= STACK_HALL && !leftOut(c.vary(x, y, 14250), Math.min(1, share * amount(x, y)));
  }
  return made;
}

/** Twice the signed area of a ring: positive counter-clockwise. */
function signed(p: number[]): number {
  let s = 0;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) s += p[j] * p[i + 1] - p[i] * p[j + 1];
  return s;
}
/** A ring counter-clockwise, as outer rings are. */
const ccw = (p: number[]) => (signed(p) > 0 ? p : reversed(p));
/** A ring the other way round. */
function reversed(p: number[]): number[] {
  const out: number[] = [];
  for (let i = p.length - 2; i >= 0; i -= 2) out.push(p[i], p[i + 1]);
  return out;
}
