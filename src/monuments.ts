import { newSolid, type Build, type Solid } from './buildings';
import { LOD, shows } from './lod';
import { hash } from './rng';
import { LINEWORK, WATER } from './settings';
import type { Rect } from './shape';
import { local } from './vehicles';

type Frame = ReturnType<typeof local>;
type Level = [z: number, radius: number, offset?: number];

/** Turn a profile about the local vertical. Ink the rim and silhouette, leaving curved stone faces clear. */
function turned(B: Build, s: Solid, T: Frame, levels: Level[], sides = 24, breadth = 1): void {
  const rings = levels.map(([z, radius, offset = 0]) => Array.from({ length: sides }, (_, i) => {
    const a = 2 * Math.PI * i / sides;
    return T.P(offset + radius * Math.cos(a), breadth * radius * Math.sin(a), z);
  }));
  for (let k = 1; k < rings.length; k++) {
    const lo = rings[k - 1], hi = rings[k];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      s.faces.push([[...lo[i], ...lo[j], ...hi[j], ...hi[i]]]);
    }
  }
  // Join each flank from foot to lip so a short section of the curve survives at town scale.
  const xs = rings[0].map(([x, y]) => B.cam.sx(x, y));
  for (const i of [xs.indexOf(Math.min(...xs)), xs.indexOf(Math.max(...xs))])
    s.lines.push({ pen: LINEWORK, pts: rings.flatMap(ring => ring[i]) });
  const top = rings[rings.length - 1].flat();
  s.faces.push([top]);
  s.lines.push({ pen: LINEWORK, pts: rings[0].flat(), closed: true }, { pen: LINEWORK, pts: top, closed: true });
}

/** A stone basin with a two-tier cascade or a crown of jets around a tall central plume. */
function fountain(B: Build, s: Solid, T: Frame, cascade: boolean, detailed: boolean): void {
  const sides = cascade ? 24 : 8;
  turned(B, s, T, [[0, 4.2], [0.75, 4.65]], sides);
  if (detailed) {
    const inside = Array.from({ length: sides }, (_, i) => {
      const a = 2 * Math.PI * i / sides;
      return T.P(4.12 * Math.cos(a), 4.12 * Math.sin(a), 0.78);
    });
    s.lines.push({ pen: WATER, pts: inside.flat(), closed: true });
  }
  if (cascade) {
    turned(B, s, T, [[0.75, 0.95], [1.4, 0.54], [2.65, 0.58], [3.05, 1.65], [3.5, 2.1]]);
    turned(B, s, T, [[3.5, 0.48], [4.65, 0.33], [5.15, 1.14]]);
  } else {
    turned(B, s, T, [[0.75, 1.24], [1.26, 1.05], [1.75, 0.64]], 8);
  }
  // The lower cascade spills outwards. The jet fountain throws its water in towards the nozzle.
  const count = detailed ? 7 : 4;
  for (let i = 0; i < count; i++) {
    const a = (i + 0.25) * 2 * Math.PI / count;
    const pts: number[] = [];
    for (let j = 0; j <= 12; j++) {
      const t = j / 12;
      const rad = cascade ? 2.08 + 1.5 * t : 3.75 - 2.8 * t;
      const z = cascade ? 3.5 + t * 0.6 - 3.2 * t * t : 0.85 + 12.6 * t * (1 - t);
      pts.push(...T.P(rad * Math.cos(a), rad * Math.sin(a), z));
    }
    s.lines.push({ pen: WATER, pts });
  }
  const start = cascade ? 5.15 : 1.75;
  const plume = cascade ? 0.44 : 0.78;
  const pts: number[] = [];
  for (let j = 0; j <= 16; j++) {
    const t = j / 16;
    pts.push(...T.P((2 * t - 1) * plume, 0, start + 4 * t * (1 - t) * (6.4 - start)));
  }
  s.lines.push({ pen: WATER, pts });
}

/** A bronze figure in wind-blown robes, with swept wings or a standard held clear of the head. */
function statue(B: Build, s: Solid, T: Frame, winged: boolean, detailed: boolean): void {
  T.box(-2.25, 2.25, -1.85, 1.85, 0, 0.72);
  T.box(-1.72, 1.72, -1.42, 1.42, 0.72, 2.9);
  if (detailed) T.box(-1.92, 1.92, -1.57, 1.57, 2.9, 3.28);
  const z = detailed ? 3.28 : 2.9;
  // Carry the outline of the swept hem up the shoulders, round the neck and over the head.
  turned(B, s, T, [
    [z, 1.48, -0.28], [4.4, 1.27, -0.24], [6.3, 0.66, 0.14], [7.25, 0.93],
    [7.52, 0.37, 0.08], [7.73, 0.38, 0.12], [8.01, 0.72, 0.17], [8.56, 0.67, 0.21], [8.9, 0.16, 0.16],
  ], 12, 0.75);
  if (winged) {
    // The wings sweep up behind the shoulders. The notches divide the long flight feathers.
    for (const d of [-1, 1]) {
      T.plate([[0.48 * d, 0.28, 6.7], [1.28 * d, 0.45, 8.1], [2.98 * d, 0.85, 9.95],
        [2.57 * d, 0.78, 8.25], [2.12 * d, 0.65, 8.46], [2 * d, 0.53, 7.63], [1.47 * d, 0.43, 7.60], [0.92 * d, 0.34, 6.64]]);
      if (detailed) T.line([0.92 * d, 0.25, 7.05], [1.53 * d, 0.43, 7.98], [2.48 * d, 0.67, 9.08]);
    }
  } else {
    T.plate([[0.6, -0.18, 7.35], [1.15, -0.3, 6.96], [1.96, -0.4, 7.45], [2.04, -0.4, 7.05],
      [1.17, -0.3, 6.23], [0.45, -0.18, 6.66]]);
    T.line([1.98, -0.4, z], [1.98, -0.4, 10.2]);
    T.plate([[1.98, -0.4, 10.12], [0.88, -0.25, 9.86], [-0.10, 0.0, 10.05],
      [0.25, -0.02, 9.24], [1.05, -0.28, 9.08], [1.98, -0.4, 9.36]]);
  }
  if (detailed) {
    T.line([-0.32, -0.48, 6.38], [-0.57, -0.73, 5.03], [-1.04, -0.83, z + 0.22]);
    T.line([0.36, -0.46, 6.28], [0.56, -0.73, 4.21], [0.68, -0.76, z + 0.15]);
  }
}

/** Draw an image pin's monument in the square's local frame, broadside enough to read its silhouette. */
export function pinnedMonument(B: Build, kind: 'fountain' | 'statue', r: Rect): Solid {
  const s = newSolid();
  let { ux, uy } = r;
  if (Math.abs(ux * B.cam.cb - uy * B.cam.sb) < Math.SQRT1_2) [ux, uy] = [-uy, ux];
  if (ux * B.cam.cb - uy * B.cam.sb < 0) [ux, uy] = [-ux, -uy];
  const T = local(B, s, r.cx, r.cy, ux, uy);
  const variant = hash(...B.key(r.cx, r.cy), B.set.seed, kind === 'fountain' ? 31051 : 31052);
  const detailed = shows(B.cam, LOD.monumentDetail);
  if (kind === 'fountain') fountain(B, s, T, variant < 0.5, detailed);
  else statue(B, s, T, variant < 0.5, detailed);
  s.shade = s.faces;
  s.facet = kind;
  return s;
}
