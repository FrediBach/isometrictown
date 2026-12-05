import type { Camera } from './camera';
import { pointInRing } from './geo';
import type { Occupancy } from './image-blocks';
import { containsSite, Ground, Index } from './image-check';
import { walk } from './streets';
import type { PlacedPin } from './image-pins';
import { toneAt, type Target } from './image-read';
import type { StyleId } from './styles';
import { corners } from './shape';
import type { Area, Town, Way } from './tiles';

/**
 * How much more exposed stone and how many more quarries each style has than the middling ones:
 * more in the mountains and the north, almost none on the Dutch polders. Hand estimates until the
 * amenity lab learns them (§9.3 of docs/plans/image-auto-placement.md).
 */
export const ROCK_RATE: Partial<Record<StyleId, number>> = { alpine: 2, nordic: 1.8, arid: 1.5, mediterranean: 1.3, antipodean: 1.2, central: 0.8, eastern: 0.8, french: 0.9, tropical: 0.6, dutch: 0.1 };

/**
 * Fit exposed stone into meadow, with worked pits close to a road or farm track, more or fewer of
 * each by `rate`. Quarry pins get theirs first, beside the road or track nearest them within
 * `reach`; the ids of those that got one.
 */
export function rockSites(town: Town, meadow: Area[], cam: Camera, target: Target, ground: Ground, occ: Occupancy, vary: (x: number, y: number, salt: number) => number, pins?: readonly PlacedPin[], rate = 1, reach = 80): string[] {
  const made: string[] = [];
  if (!meadow.length) return made;
  const index = new Index();
  meadow.forEach((a, i) => index.add(i, a.shape[0].pts));
  const [left, top, right, bottom] = cam.rect;
  const pits: [number, number][] = [];
  const fitsSheet = (x: number, y: number) => {
    const sx = cam.sx(x, y), sy = cam.sy(x, y, 0);
    return sx >= left && sx < right && sy >= top && sy < bottom;
  };
  const kept = pins?.filter(p => p.kind === 'meadow');

  // Test the centre and rim against the picture, then the whole outline against the land plan.
  // The town's own keep off paper the picture leaves blank; a pin need only stand on the picture.
  function place(x: number, y: number, radius: number, mouth?: [number, number], pinned = false): boolean {
    const hosts = index.at(x, y);
    if (!hosts.length || ground.front(x, y) < radius + 1) return false;
    const fitsImage = (u: number, v: number) => {
      const sx = cam.sx(u, v), sy = cam.sy(u, v, 0);
      if (sx < left || sx >= right || sy < top || sy >= bottom) return false;
      const tone = toneAt(target, sx, sy);
      return tone !== null && (pinned || tone < 0.97);
    };
    if (!fitsImage(x, y)) return false;
    const turn = 2 * Math.PI * vary(x, y, 14780);
    const aspect = mouth ? 0.62 + 0.37 * vary(x, y, 14781) : 0.48 + 0.36 * vary(x, y, 14781);
    const count = 7 + Math.floor(4 * vary(x, y, 14782));
    const cos = Math.cos(turn), sin = Math.sin(turn);
    const pts: number[] = [], hole: number[] = [];
    for (let i = 0; i < count; i++) {
      const angle = 2 * Math.PI * (i + 0.35 * vary(x + i, y, 14783)) / count;
      const u = radius * Math.cos(angle), v = radius * aspect * Math.sin(angle);
      const px = x + u * cos - v * sin, py = y + u * sin + v * cos;
      if (!fitsImage(px, py)) return false;
      pts.push(px, py);
      hole.unshift(px, py);
    }
    const host = hosts.map(i => meadow[i]).find(a => containsSite(a.shape, pts));
    if (!host || kept?.some(p => pointInRing(p.x, p.y, pts)) || ground.crossesStream(pts) || !occ.allows(pts, 0)) return false;
    host.shape.push({ pts: hole, seam: new Uint8Array(count) });
    const shape = [{ pts, seam: new Uint8Array(count) }];
    if (mouth) town.landuse.push({ cls: 'quarry', shape, quarryAccess: mouth });
    else town.cover.push({ cls: 'rock', shape });
    occ.fill([pts]);
    return true;
  }

  const access = (w: Town['ways'][number]) => !w.bridge && (w.cls === 'track' || w.kind === 'road' && ['minor', 'service', 'tertiary', 'secondary', 'primary'].includes(w.cls));
  // Pinned quarries: the nearest verge within reach that takes a pit, the larger size first.
  for (const p of pins ?? []) {
    if (p.kind !== 'quarry') continue;
    const spots: [d: number, mx: number, my: number, ux: number, uy: number, back: number][] = [];
    for (const w of town.ways) {
      if (!access(w)) continue;
      walk(w.pts, 5, 10, 5, (mx, my, ux, uy) => {
        if (Math.hypot(mx - p.x, my - p.y) > reach + 40) return;
        for (const side of [-1, 1]) spots.push([Math.hypot(mx - side * uy * 30 - p.x, my + side * ux * 30 - p.y), mx, my, ux, uy, side * (2 + w.width / 2)]);
      });
    }
    spots.sort((a, b) => a[0] - b[0]);
    found: for (const [d, mx, my, ux, uy, back] of spots) {
      if (d > reach) break;
      for (const radius of [30, 23, 17]) {
        const offset = back + Math.sign(back) * radius;
        const x = mx - uy * offset, y = my + ux * offset;
        if (place(x, y, radius, [mx, my], true)) {
          pits.push([x, y]);
          made.push(p.id);
          break found;
        }
      }
    }
    if (made.at(-1) === p.id) continue;
    // Out in open meadow, a pit near the pin with a track of its own to the nearest road or track.
    const centres: [number, number][] = [[p.x, p.y]];
    for (const r of [25, 50, 75, 100]) for (let k = 0; k < 8; k++) if (r <= reach) centres.push([p.x + r * Math.cos(k * Math.PI / 4), p.y + r * Math.sin(k * Math.PI / 4)]);
    track: for (const [x, y] of centres) {
      const way = nearestWay(town.ways.filter(access), x, y, OWN_TRACK);
      if (!way) continue;
      const [wx, wy, half] = way, d = Math.hypot(wx - x, wy - y), ux = (wx - x) / d, uy = (wy - y) / d;
      for (const radius of [30, 23, 17]) {
        // The track leaves the pit's mouth and stops at the verge.
        const ax = x + ux * (radius + 1), ay = y + uy * (radius + 1), bx = wx - ux * (half + 1), by = wy - uy * (half + 1);
        if ((bx - ax) * ux + (by - ay) * uy < 4) continue;
        const lane = corners({ cx: (ax + bx) / 2, cy: (ay + by) / 2, ux, uy, L: Math.hypot(bx - ax, by - ay), w: 3 });
        if (!occ.allows(lane, 0) || ground.crossesStream(lane) || !fitsSheet(ax, ay) || !fitsSheet(bx, by)) continue;
        if (!place(x, y, radius, [wx, wy], true)) continue;
        const lanePts = [wx, wy, ax, ay];
        town.ways.push({ kind: 'path', cls: 'track', unpaved: true, width: 0, pts: lanePts });
        occ.way({ kind: 'path', cls: 'track', width: 1.5, pts: lanePts }, 0.5);
        pits.push([x, y]);
        made.push(p.id);
        break track;
      }
    }
  }
  // Try a pit just beyond the verge. Keep separate workings at least half a kilometre apart.
  for (const w of town.ways) {
    if (!access(w)) continue;
    for (let i = 2; i < w.pts.length; i += 2) {
      const dx = w.pts[i] - w.pts[i - 2], dy = w.pts[i + 1] - w.pts[i - 1], length = Math.hypot(dx, dy);
      const mx = w.pts[i] - dx / 2, my = w.pts[i + 1] - dy / 2;
      if (length < 1 || vary(mx, my, 14784) > Math.min(0.9, 0.22 * rate)) continue;
      const radius = 23 + 14 * vary(mx, my, 14785);
      const offset = (radius + 2 + w.width / 2) * (vary(mx, my, 14786) < 0.5 ? -1 : 1);
      const x = mx - dy * offset / length, y = my + dx * offset / length;
      if (!pits.some(([px, py]) => Math.hypot(x - px, y - py) < 500) && place(x, y, radius, [mx, my])) pits.push([x, y]);
    }
  }
  const [x0, y0, x1, y1] = cam.region(0);
  for (let u = Math.floor(x0 / 120) * 120; u < x1; u += 120)
    for (let v = Math.floor(y0 / 120) * 120; v < y1; v += 120) {
      // Fewer outcrops where the style has less stone; a second one in a cell where it has more.
      if (rate < 1 && vary(u, v, 14791) >= rate) continue;
      const x = u + 30 + 60 * vary(u, v, 14787), y = v + 30 + 60 * vary(u, v, 14788);
      place(x, y, 11 + 15 * vary(x, y, 14789));
      if (rate > 1 && vary(u, v, 14792) < rate - 1) {
        const x2 = u + 60 * vary(u, v, 14793), y2 = v + 60 * vary(u, v, 14794);
        place(x2, y2, 9 + 10 * vary(x2, y2, 14795));
      }
    }
  return made;
}

/** How far a pinned quarry's own track may run to the nearest road or track, m. */
const OWN_TRACK = 600;

/** The nearest point on any of `ways` within `reach` of a point, with the way's half-width. */
function nearestWay(ways: Way[], x: number, y: number, reach: number): [number, number, number] | null {
  let best: [number, number, number] | null = null, bd = reach;
  for (const w of ways) {
    const p = w.pts;
    for (let k = 2; k < p.length; k += 2) {
      const ax = p[k - 2], ay = p[k - 1], dx = p[k] - ax, dy = p[k + 1] - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      const qx = ax + dx * t, qy = ay + dy * t, d = Math.hypot(qx - x, qy - y);
      if (d < bd) [best, bd] = [[qx, qy, w.width / 2], d];
    }
  }
  return best;
}
