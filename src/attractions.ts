import { newSolid, type Build, type Solid } from './buildings';
import type { Camera } from './camera';
import { hedgeMaze } from './hedge-maze';
import { hash } from './rng';
import { shipwreck, watermill } from './waterfront-attractions';
import { left } from './decay';
import { ATTRACTION_HEIGHT, isAttraction } from './image-pins';
import { onMask, type Extra } from './infra';
import { LOD, shows } from './lod';
import type { Masks } from './nature';
import type { Paper } from './raster';
import { LINEWORK, ROOFS } from './settings';
import { bestRect } from './shape';
import type { Town } from './tiles';
import { local } from './vehicles';

type Frame = ReturnType<typeof local>;
const TAU = 2 * Math.PI;

/** A horizontal ring of world points, starting half a bay round to centre a bay on each axis. */
function ring(T: Frame, n: number, rx: number, ry: number, z: number): number[][] {
  return Array.from({ length: n }, (_, i) => {
    const a = TAU * (i + 0.5) / n;
    return T.P(rx * Math.cos(a), ry * Math.sin(a), z);
  });
}

function stroke(s: Solid, pts: number[][], pen = LINEWORK, closed = false): void {
  s.lines.push({ pts: pts.flat(), pen, closed });
}

/** Join successive rings with opaque panels. The modeller chooses which seams carry ink. */
function skin(s: Solid, lower: number[][], upper: number[][]): void {
  for (let i = 0; i < lower.length; i++) {
    const j = (i + 1) % lower.length;
    s.faces.push([[...lower[i], ...lower[j], ...upper[j], ...upper[i]]]);
  }
}

function circus(T: Frame, s: Solid, cam: Camera): void {
  const fine = shows(cam, LOD.attractionDetail);
  const n = 12;
  const hem = ring(T, n, 16, 11, 0.1);
  const eave = ring(T, n, 16, 11, 4);
  const shoulder: number[][] = [], ridge: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = TAU * (i + 0.5) / n;
    const x = Math.cos(a), y = Math.sin(a);
    shoulder.push(T.P(12 * x, 6 * y, 7 + 1.5 * Math.abs(x)));
    ridge.push(T.P(7 * x / Math.cos(Math.PI / n), 0, 10 + 4 * Math.abs(x) / Math.cos(Math.PI / n)));
  }
  skin(s, eave, shoulder);
  skin(s, shoulder, ridge);
  stroke(s, ridge.slice(0, n / 2), ROOFS);
  stroke(s, eave, LINEWORK, true);
  // The south-facing bay has its canvas parted into two triangular flaps.
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (i === 8) {
      const head = eave[i].map((v, k) => (v + eave[j][k]) / 2);
      for (const k of [i, j]) {
        s.faces.push([[...hem[k], ...eave[k], ...head]]);
        stroke(s, [hem[k], head]);
      }
    } else {
      if (fine) {
        const dip = eave[i].map((v, k) => (v + eave[j][k]) / 2 - (k === 2 ? 0.85 : 0));
        stroke(s, [eave[i], dip, eave[j]], ROOFS);
      }
      s.faces.push([[...hem[i], ...hem[j], ...eave[j], ...eave[i]]]);
      stroke(s, [hem[i], hem[j]]);
    }
    if (shows(cam, LOD.attractionDetail, 5) || i % 3 === 0) stroke(s, [hem[i], eave[i], shoulder[i], ridge[i]], i % 2 ? LINEWORK : ROOFS);
  }
  for (const x of [-7, 7]) {
    T.line([x, 0, 14], [x, 0, 17]);
    if (fine) T.plate([[x, 0, 17], [x + 3, 0, 16.4], [x, 0, 15.6]]);
  }
}

function windmill(T: Frame, s: Solid, cam: Camera): void {
  const fine = shows(cam, LOD.attractionDetail);
  const foot = ring(T, 10, 4.4, 4.4, 0.1), neck = ring(T, 10, 2.7, 2.7, 12);
  const cap = ring(T, 10, 3.5, 3.5, 12.3);
  skin(s, foot, neck);
  skin(s, neck, cap);
  const apex = T.P(0, 0, 16.3);
  const xs = foot.map(([x, y]) => cam.sx(x, y));
  const left = xs.indexOf(Math.min(...xs)), right = xs.indexOf(Math.max(...xs));
  for (let i = 0; i < foot.length; i++) {
    s.faces.push([[...cap[i], ...cap[(i + 1) % cap.length], ...apex]]);
    if (i === left || i === right || (fine && i % 3 === 0)) stroke(s, [foot[i], neck[i]]);
    if (i === left || i === right || (fine && i % 2 === 0)) stroke(s, [cap[i], apex], ROOFS);
  }
  stroke(s, foot, LINEWORK, true);
  stroke(s, cap, ROOFS, true);
  if (fine) {
    // A gallery encircles the tower where the miller can reach the sails.
    const gallery = ring(T, 10, 4.6, 4.6, 5.8), rail = ring(T, 10, 4.6, 4.6, 7);
    s.faces.push([gallery.flat()]);
    stroke(s, gallery, LINEWORK, true);
    stroke(s, rail, LINEWORK, true);
    for (let i = 0; i < gallery.length; i++) stroke(s, [gallery[i], rail[i]]);
    T.line([-0.8, -4.15, 0.1], [-0.8, -3.88, 2.4], [0.8, -3.88, 2.4], [0.8, -4.15, 0.1]);
  }
  // The stock is bare near the axle. The sailcloth starts further out and widens towards the tip.
  for (let i = 0; i < 4; i++) {
    const a = 0.52 + i * TAU / 4, dx = Math.cos(a), dz = Math.sin(a);
    const sail = (r: number, w: number) => T.P(r * dx - w * dz, -4, 12.9 + r * dz + w * dx);
    const panel = [sail(3.3, 0), sail(9.4, 0), sail(9.4, 1.9), sail(3.3, 1.1)];
    s.faces.push([panel.flat()]);
    if (shows(cam, LOD.attractionDetail, 5)) {
      stroke(s, panel, LINEWORK, true);
      stroke(s, [sail(0, 0), panel[0]]);
    } else stroke(s, [sail(0, 0), sail(9.4, 0.8)]);
    if (fine) for (const t of [0.25, 0.5, 0.75]) stroke(s, [sail(3.3 + 6.1 * t, 0), sail(3.3 + 6.1 * t, 1.1 + 0.8 * t)], ROOFS);
  }
}

function ferrisWheel(T: Frame, s: Solid, cam: Camera): void {
  const fine = shows(cam, LOD.attractionDetail);
  const cabins = shows(cam, LOD.attractionDetail, 5);
  const z = 19, r = 14, n = fine ? 12 : cabins ? 8 : 6;
  const rim = (a: number, b: number) => T.P(r * Math.cos(a), b, z + r * Math.sin(a));
  // A narrow gap between the two rims shows the depth of the wheel at larger print sizes.
  for (const b of fine ? [-1.5, 1.5] : [0]) {
    const circle = Array.from({ length: 48 }, (_, i) => rim(TAU * i / 48, b));
    stroke(s, circle, LINEWORK, true);
    for (let i = 0; i < n; i++) {
      const a = TAU * i / n;
      if (b <= 0) stroke(s, [T.P(0, b, z), rim(a, b)], ROOFS);
      if (b > 0) stroke(s, [rim(a, -b), rim(a, b)]);
    }
  }
  for (const side of cabins ? [-1, 1] : [-1]) {
    for (const x of [-8, 8]) {
      if (!cabins) {
        T.line([x, side * 5, 0], [0, side * 2, z]);
        continue;
      }
      T.plate([[x - 0.7, side * 5, 0], [x + 0.7, side * 5, 0], [0.5, side * 2, z], [-0.5, side * 2, z]]);
    }
  }
  if (!cabins) return;
  T.line([0, -2, z], [0, 2, z]);
  for (let i = 0; i < n; i++) {
    const a = TAU * i / n, x = r * Math.cos(a), top = z + r * Math.sin(a);
    if (fine) {
      T.line([x - 1, -1.1, top - 1.7], [x, -1.1, top], [x + 1, -1.1, top - 1.7]);
      T.box(x - 1.2, x + 1.2, -1.3, 1.3, top - 2.9, top - 1.7);
    } else {
      T.line([x, 0, top], [x + 1.3, 0, top - 1.3], [x + 1, 0, top - 2.8], [x - 1, 0, top - 2.8], [x - 1.3, 0, top - 1.3], [x, 0, top]);
    }
  }
}

function bandstand(T: Frame, s: Solid, cam: Camera): void {
  const fine = shows(cam, LOD.attractionDetail);
  const n = 8, deck = ring(T, n, 5.7, 5.7, 1.2), base = ring(T, n, 5.7, 5.7, 0.1);
  skin(s, base, deck);
  s.faces.push([deck.flat()]);
  stroke(s, base, LINEWORK, true);
  stroke(s, deck, LINEWORK, true);
  const eave = ring(T, n, 6.3, 6.3, 5.5), crown = ring(T, n, 2.3, 2.3, 6.8);
  const tip = T.P(0, 0, 9.3);
  skin(s, eave, crown);
  s.faces.push([eave.flat()]);
  const rail = ring(T, n, 5.35, 5.35, 2.4);
  const posts = ring(T, n, 5.35, 5.35, 1.2), heads = ring(T, n, 5.35, 5.35, 5.85);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    s.faces.push([[...crown[i], ...crown[j], ...tip]]);
    stroke(s, [eave[i], crown[i], tip], ROOFS);
    stroke(s, [posts[i], heads[i]]);
    if (fine && i !== 5) {
      stroke(s, [rail[i], rail[j]]);
      stroke(s, [posts[i], rail[j]]);
    }
  }
  stroke(s, eave, LINEWORK, true);
  if (fine) {
    T.line([0, 0, 9.3], [0, 0, 10]);
    T.box(-1.8, 1.8, -6.4, -5, 0, 0.55);
  }
}

/** A tethered balloon with sewn gores and a wicker basket suspended over its winch cart. */
function balloon(T: Frame, s: Solid, cam: Camera): void {
  const fine = shows(cam, LOD.attractionDetail), n = 32;
  const profile = [[16.6, 1.3], [18.4, 2.6], [21.2, 4.8], [24.7, 7.0], [27.6, 7.9],
    [30.3, 7.8], [32.8, 6.7], [34.7, 4.7], [35.65, 2.4], [36, 0.6]];
  const rings = profile.map(([z, r]) => ring(T, n, r, r, z));
  for (let k = 1; k < rings.length; k++) skin(s, rings[k - 1], rings[k]);
  s.faces.push([rings[0].flat()], [rings[rings.length - 1].flat()]);
  // Walk the outside of the convex envelope in projection, retaining world points for hidden lines.
  const vertices = rings.flat().map(p => ({ p, x: cam.sx(p[0], p[1]), y: cam.sy(p[0], p[1], p[2]) }));
  const outline: number[][] = [];
  for (let i = 0; i < 96; i++) {
    const a = TAU * i / 96, dx = Math.cos(a), dy = Math.sin(a);
    let best = vertices[0];
    for (const v of vertices) if ((v.x - best.x) * dx + (v.y - best.y) * dy > 0) best = v;
    if (outline.at(-1) !== best.p) outline.push(best.p);
  }
  stroke(s, outline, LINEWORK, true);
  for (let i = 0; i < n; i += fine ? 2 : 4) stroke(s, rings.map(r => r[i]), ROOFS);
  stroke(s, rings[0], LINEWORK, true);
  T.box(-1.3, 1.3, -0.95, 0.95, 11.7, 13.2);
  for (const d of [-1, 1]) {
    T.line([1.3 * d, -0.95, 13.2], [1.1 * d, -0.6, 16.6]);
    T.line([1.3 * d, -0.8, 11.8], [7 * d, -2.3, 4.8], [11 * d, -3, 0.5]);
  }
  T.box(9.4, 12.2, -4, -2, 0.45, 1.5);
  if (fine) {
    T.wheel(10, -4, 0.55);
    T.wheel(11.7, -4, 0.55);
    T.line([-1, 0.8, 12], [-5.2, 4.7, 4.5], [-8, 7, 0.15]);
    T.line([-1.3, -0.96, 12.6], [1.3, -0.96, 12.6]);
  }
}

/** An articulated sauropod mount with a sweeping tail, barrel ribs and a small head held above the shoulder. */
function dinosaur(T: Frame, s: Solid, cam: Camera): void {
  const fine = shows(cam, LOD.attractionDetail);
  // The continuous spine tapers along the tail and thickens again behind the skull.
  const spine = [[-15.7, 2.4, 0.12], [-12.1, 2.6, 0.22], [-8.4, 4.1, 0.35], [-5.1, 6.5, 0.52],
    [-2.6, 7.35, 0.62], [0.6, 7.7, 0.63], [3.6, 7.25, 0.55], [5.5, 7.8, 0.43],
    [8.0, 10.4, 0.45], [10.2, 12.6, 0.38], [11.8, 13.85, 0.37], [13.0, 14.1, 0.42]];
  const bone = (profile: number[][], b: number) => T.plate([
    ...profile.map(([x, z, r]) => [x, b, z + r]), ...profile.slice().reverse().map(([x, z, r]) => [x, b, z - r]),
  ]);
  bone(spine, 0);
  T.plate([[12.5, 0, 14.42], [13.2, 0, 15.12], [14.45, 0, 15.05], [15.85, 0, 14.18],
    [15.7, 0, 13.62], [14.3, 0, 13.67], [13.1, 0, 13.25]]);
  if (fine) T.line([13.05, -0.1, 13.7], [14.45, -0.1, 12.85], [15.6, -0.1, 13.16]);
  const ribs = fine ? 8 : 5;
  for (let i = 0; i < ribs; i++) {
    const t = (i + 0.5) / ribs, a = -4.0 + 7.7 * t, bulge = Math.sin(Math.PI * t);
    const back = 7.18 + 0.38 * bulge;
    s.lines.push({ pen: LINEWORK, pts: Array.from({ length: 19 }, (_, j) => {
      const theta = TAU * j / 18;
      const drop = (1 - Math.cos(theta)) * 0.5;
      return T.P(a - drop * 0.85, Math.sin(theta) * (1.15 + 0.95 * bulge), back - drop * (2.1 + 1.6 * bulge));
    }).flat() });
  }
  for (const side of [-1, 1]) for (const hip of [-3.9, 3.3]) {
    const b = side * 1.25, stride = side * (hip < 0 ? 0.8 : -0.7);
    const knee = hip + stride + (hip < 0 ? 0.8 : -0.45), ankle = hip + stride * 1.5;
    T.plate([[hip - 0.53, b, 6.4], [hip + 0.65, b, 6.35], [knee + 0.38, b, 3.35], [ankle + 0.25, b, 1.02],
      [ankle + 0.8, b, 0.55], [ankle - 0.35, b, 0.55], [ankle - 0.25, b, 1.02], [knee - 0.35, b, 3.36]]);
    T.line([hip, b, 6.2], [hip + 0.45, b * 0.55, 7.0], [hip, 0, 7.15]);
  }
  for (const x of [-4, 4]) {
    T.box(x - 0.8, x + 0.8, -0.75, 0.75, 0, 0.35);
    T.line([x, 0, 0.35], [x, 0, 6.9]);
  }
  if (fine) for (let i = 1; i < spine.length - 2; i++) {
    const [x, z, r] = spine[i];
    T.line([x - 0.25, 0, z + r], [x - 0.55, 0, z + r + 0.65], [x + 0.18, 0, z + r]);
  }
}

const MODELS = { circus, windmill, ferrisWheel, bandstand, balloon, dinosaur, hedgeMaze, watermill, shipwreck };

/** Build the attractions on the plots reserved by image pins, with the same depth and pens as the town. */
export function attractions(B: Build, paper: Paper, town: Town, M: Masks): Extra {
  const solids: Solid[] = [];
  for (const a of town.landuse) {
    if (!a.sitePin || !isAttraction(a.cls)) continue;
    const r = bestRect(a.shape[0].pts).rect;
    if (!r) continue;
    const { cx, cy, ux, uy } = r;
    const span = a.cls === 'hedgeMaze' || a.cls === 'shipwreck' ? r.L : ATTRACTION_HEIGHT[a.cls];
    if (!shows(B.cam, LOD.attraction, span)) continue;
    const bank = a.cls === 'watermill' || a.cls === 'shipwreck';
    if (onMask(paper, M.road, cx, cy) || (!bank && onMask(paper, M.water, cx, cy)) || onMask(paper, M.foot, cx, cy)) continue;
    if (a.cls === 'circus' && B.set.abandon > 0 && left(B, 'leisure', cx, cy, 31040)) continue;
    if (a.cls === 'balloon' && B.set.abandon > 0 && left(B, 'leisure', cx, cy, 31082)) continue;
    const s = newSolid();
    // Face the entrance or sails towards the near side of the fitted plot.
    const sign = ux * B.cam.cb - uy * B.cam.sb < 0 ? -1 : 1;
    const pts = a.shape[0].pts;
    // Bank sites keep the fitted direction. The left of the mill is always its wheel side.
    const length = Math.hypot(pts[2] - pts[0], pts[3] - pts[1]);
    const T = bank ? local(B, s, cx, cy, (pts[2] - pts[0]) / length, (pts[3] - pts[1]) / length) : local(B, s, cx, cy, ux * sign, uy * sign);
    MODELS[a.cls](T, s, B.cam, hash(...B.key(cx, cy), B.set.seed, 31080) * 0x100000000);
    s.facet = a.cls;
    s.shade = s.faces;
    solids.push(s);
  }
  return { solids, draw: () => {} };
}
