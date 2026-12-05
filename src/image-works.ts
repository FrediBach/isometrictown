/**
 * Where image towns work outside their shops (§17 of docs/plans/image-auto-placement.md): farmsteads
 * out among the fields, and chimney stacks over the works. Pins put each up near where they point;
 * the town's own follow the land, the style and the picture, and Amenities sets how many.
 */
import { ringArea, toRing } from './geo';
import { apart, leftOut } from './image-amenities';
import { centre, inShape } from './image-check';
import { MAX_BUILDINGS, type BuildContext } from './image-buildings';
import { pinReach, pinsAt } from './image-pins';
import { toneAt } from './image-read';
import { choose, settlementNear } from './image-siting';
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

/**
 * The farm a road or track can serve at a point along it: a barn in its yard to one side, then the
 * other, then further back, wherever `keep` allows.
 */
function farmBeside(town: Town, c: WorksContext, fields: Town['cover'], w: Way, mx: number, my: number, ux: number, uy: number, side: number, keep: (x: number, y: number) => boolean = () => true): [number, number] | null {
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
    if (!fields.some(a => inShape(a.shape, x, y) && a.shape.every(r => toRing(x, y, r.pts) > reach))) continue;
    const pts = corners({ ...site, L: BARN[0], w: BARN[1] });
    town.buildings.push({ shape: [{ pts, seam: new Uint8Array(4) }], h: BARN_HEIGHT, min: 0 });
    town.tagged.push({ x, y, building: 'barn', roof: 'gabled', from: 'image' });
    town.landuse.push({ cls: 'farmyard', shape: [{ pts: yard, seam: new Uint8Array(4) }] });
    laid.add(yard);
    return [x, y];
  }
  return null;
}

/** Roads and tracks a farm can stand beside. */
const farmAccess = (w: Way) => !w.bridge && !w.service && (w.cls === 'track' || w.kind === 'road');

/**
 * Farmsteads among the fields, beside roads and farm tracks: the pinned ones first, each beside the
 * road or track nearest its pin, then the town's own, as many as the style's farms hold its open land
 * (`FARM_HA`), times Amenities, spread over it and leaning to the edge of the village in the styles
 * whose farmers live there. The ids of the pins that got one.
 */
export function farmsteads(town: Town, c: WorksContext): string[] {
  const made: string[] = [];
  const fields = town.cover.filter(a => a.cls === 'farmland' || a.cls === 'meadow');
  if (!fields.length) return made;
  const farms: [number, number][] = [];
  const reach = pinReach(c.set.scale);
  for (const p of pinsAt(c.pins, 'build')) {
    if (p.kind !== 'farm' || town.buildings.length >= MAX_BUILDINGS) continue;
    const spots: [number, Way, number, number, number, number][] = [];
    for (const w of town.ways) {
      if (!farmAccess(w)) continue;
      walk(w.pts, 3, 6, 3, (mx, my, ux, uy) => {
        if (Math.hypot(mx - p.x, my - p.y) < reach + 40) spots.push([Math.hypot(mx - p.x, my - p.y), w, mx, my, ux, uy]);
      });
    }
    spots.sort((a, b) => a[0] - b[0]);
    for (const [, w, mx, my, ux, uy] of spots.slice(0, 80)) {
      // The side the pin is on first.
      const side = (p.x - mx) * -uy + (p.y - my) * ux >= 0 ? 1 : -1;
      const at = farmBeside(town, c, fields, w, mx, my, ux, uy, side, (x, y) => Math.hypot(x - p.x, y - p.y) <= reach);
      if (!at) continue;
      farms.push(at);
      made.push(p.id);
      break;
    }
  }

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
  if (wanted <= 0) return made;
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
  choose(spots, ({ x, y, belt, v }) => {
    const f = amount(x, y), gap = apart(belt ? BELT_SPACING : spacing, Math.max(1, f));
    return f <= 0 || farms.some(([a, b]) => Math.hypot(a - x, b - y) < gap) ? -Infinity : v;
  }, ({ w, x, y, ux, uy }) => {
    if (tries-- <= 0 || town.buildings.length >= MAX_BUILDINGS) return false;
    const at = farmBeside(town, c, fields, w, x, y, ux, uy, c.vary(x, y, 14753) < 0.5 ? -1 : 1);
    if (!at) return false;
    farms.push(at);
    return true;
  }, -Infinity, wanted);
  return made;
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
 * Amenities. Every other hall is marked to have none. The ids of the pins that got one.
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
