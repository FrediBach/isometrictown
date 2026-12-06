import { nearestOn, toRing } from './geo';
import { containsSite, inShape, overlapsSite, ringsMeet, type Ground } from './image-check';
import { corridor } from './image-ferries';
import { corners, type Rect } from './shape';
import { walk } from './streets';
import type { Shape, Town } from './tiles';

type Candidate = { rect: Rect; distance: number; beach?: Shape };

/** Fit a mill with its wheel on the wet side, or a wreck across a waterline or entirely on sand. */
export function bankSite(town: Town, kind: 'watermill' | 'shipwreck', pin: { x: number; y: number }, reach: number,
    [half, deep]: readonly [number, number], ground: Ground, suitable: (q: number[]) => boolean): number[] | undefined {
  const mill = kind === 'watermill', candidates: Candidate[] = [];
  const add = (cx: number, cy: number, ux: number, uy: number, beach?: Shape) => {
    const distance = Math.hypot(cx - pin.x, cy - pin.y);
    if (distance <= reach) candidates.push({ rect: { cx, cy, ux, uy, L: 2 * half, w: 2 * deep }, distance, beach });
  };
  // The left of an oriented bank is wet, including the rings round islands.
  const bank = (x: number, y: number, ux: number, uy: number, setback = 0) => {
    const d = setback + (mill ? 3.2 : 0);
    add(x + uy * d, y - ux * d, ux, uy);
  };
  for (const [index, shape] of town.water.entries()) for (const { pts } of shape) {
    if (mill && /sea|ocean/.test(town.waterCls[index])) continue;
    if (toRing(pin.x, pin.y, pts) > reach + half) continue;
    walk([...pts, pts[0], pts[1]], 0, 3, 1, (x, y, ux, uy) => bank(x, y, ux, uy));
  }
  if (mill) for (const stream of town.streams) {
    walk(stream.pts, 0, 3, 1, (x, y, ux, uy) => {
      bank(x, y, ux, uy, stream.width / 2);
      bank(x, y, -ux, -uy, stream.width / 2);
    });
  }
  if (!mill) for (const beach of town.cover) {
    if (beach.cls !== 'beach' || (!inShape(beach.shape, pin.x, pin.y) && toRing(pin.x, pin.y, beach.shape[0].pts) > reach)) continue;
    // A stranded hull follows the nearest strand line, including on a sandy site without open water.
    const p = beach.shape[0].pts, edge = [...p, p[0], p[1]];
    for (let i = -Math.floor(reach / 5); i <= Math.floor(reach / 5); i++)
      for (let j = -Math.floor(reach / 5); j <= Math.floor(reach / 5); j++) {
        const x = pin.x + 5 * i, y = pin.y + 5 * j;
        if (Math.hypot(x - pin.x, y - pin.y) > reach || !inShape(beach.shape, x, y)) continue;
        const at = nearestOn(edge, x, y);
        if (at) add(x, y, at[2], at[3], beach.shape);
      }
  }
  const wet = (x: number, y: number) => town.water.some(shape => inShape(shape, x, y)) || town.streams.some(stream => {
    const at = nearestOn(stream.pts, x, y);
    return at && Math.hypot(x - at[0], y - at[1]) < stream.width / 2;
  });
  const ferryRoutes = town.ferries.map(([ax, ay, bx, by]) => corridor(ax, ay, bx, by, 12));
  for (const { rect, beach } of candidates.sort((a, b) => a.distance - b.distance)) {
    const q = corners(rect);
    if (!suitable(q) || ferryRoutes.some(p => ringsMeet(p, q))) continue;
    const { cx, cy, ux, uy } = rect;
    if (beach) {
      if (containsSite(beach, q) && !ground.crossesStream(q) && !town.water.some(shape => overlapsSite(shape, q))) return q;
    } else if (mill) {
      // The house stands on the dry half of the plot. The paddles dip just beyond the bank.
      const house = corners({ ...rect, cx: cx + uy * 1.65, cy: cy - ux * 1.65, L: 13.4, w: 7.3 });
      if (!ground.crossesStream(house) && !town.water.some(shape => overlapsSite(shape, house)) &&
          wet(cx + 2 * ux - 3.85 * uy, cy + 2 * uy + 3.85 * ux)) return q;
    } else if (wet(cx - 2 * uy, cy + 2 * ux) && !wet(cx + 2 * uy, cy - 2 * ux)) return q;
  }
}
