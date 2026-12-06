import type { Solid } from './buildings';
import type { Camera } from './camera';
import { LOD, shows } from './lod';
import { LINEWORK, ROOFS } from './settings';
import type { local } from './vehicles';

type Frame = ReturnType<typeof local>;
const TAU = 2 * Math.PI;

/** A millhouse lengthwise to the bank, with a timber wheel out over the millrace on its left. */
export function watermill(T: Frame, s: Solid, cam: Camera): void {
  const fine = shows(cam, LOD.attractionDetail);
  T.box(-6.2, 6.2, -5.1, 1.8, 0, 5.3);
  const ridge = [-6.65, 6.65].map(a => T.P(a, -1.65, 9.2));
  for (const b of [-5.55, 2.25]) {
    const lo = [-6.65, 6.65].map(a => T.P(a, b, 5.25));
    const face = [...lo[0], ...lo[1], ...ridge[1], ...ridge[0]];
    s.faces.push([face]);
    s.lines.push({ pen: ROOFS, pts: [...ridge[0], ...lo[0], ...lo[1], ...ridge[1]] });
  }
  s.lines.push({ pen: ROOFS, pts: ridge.flat() });
  for (const a of [-6.2, 6.2]) T.plate([[a, -5.1, 5.3], [a, 1.8, 5.3], [a, -1.65, 9.05]]);
  if (fine) {
    T.box(-4.9, -3.9, -3.3, -2.3, 7.3, 10);
    for (const b of [-5.12, 1.82]) {
      T.line([-5, b, 0.1], [-5, b, 3.1], [-3.1, b, 3.1], [-3.1, b, 0.1]);
      T.line([-1.6, b, 4.15], [-0.2, b, 4.15], [-0.2, b, 2.8], [-1.6, b, 2.8], [-1.6, b, 4.15]);
    }
  }
  const n = fine ? 8 : 6;
  const rim = (a: number, b: number, r: number) => T.P(2 + r * Math.cos(a), b, 3.2 + r * Math.sin(a));
  for (const b of fine ? [2.65, 4.95] : [4.95]) {
    s.lines.push({ pen: LINEWORK, pts: Array.from({ length: 36 }, (_, i) => rim(TAU * i / 36, b, 3.1)).flat(), closed: true });
    if (b < 4) continue;
    for (let i = 0; i < n / 2; i++) {
      const a = TAU * i / n;
      s.lines.push({ pen: LINEWORK, pts: [...rim(a, b, 3.1), ...rim(a + Math.PI, b, 3.1)] });
    }
  }
  T.line([2, 1.8, 3.2], [2, 5.15, 3.2]);
  for (let i = 0; i < n; i++) {
    const a = TAU * i / n;
    const blade = [rim(a, 2.55, 2.65), rim(a, 5.05, 2.65), rim(a + 0.08, 5.05, 3.25), rim(a + 0.08, 2.55, 3.25)].flat();
    s.faces.push([blade]);
    if (fine) s.lines.push({ pen: LINEWORK, pts: blade, closed: true });
  }
}

/** A heeled, waterlogged hull with missing planks, a broken mast and the remains of its sail. */
export function shipwreck(T: Frame, s: Solid, cam: Camera): void {
  const fine = shows(cam, LOD.attractionDetail);
  // The hull swells amidships and pinches in at the raised stem. One rail lies low in the water.
  const hull = (a: number, side: number, lift: number) => {
    const t = (a + 11) / 22, width = 0.18 + 2.95 * Math.sin(Math.PI * t) ** 0.72;
    const b = width * side * (0.35 + 0.65 * lift);
    return T.P(a, b, 0.16 + lift * (2.55 + 1.75 * (2 * t - 1) ** 2) - 0.28 * b);
  };
  const sections = [-11, -8.5, -6, -3.5, -1, 1.5, 4, 6.5, 9, 11];
  for (const side of [-1, 1]) {
    for (let i = 0; i < sections.length - 1; i++) {
      const a = sections[i], b = sections[i + 1];
      const intact = side > 0 ? i < 3 || i > 6 : i < 5 || i > 5;
      const hi = intact ? 0.86 : 0.27;
      const plank = [hull(a, side, 0.06), hull(b, side, 0.06), hull(b, side, hi), hull(a, side, hi)];
      s.faces.push([plank.flat()]);
      s.lines.push({ pen: LINEWORK, pts: [...plank[2], ...plank[3]] });
      if (fine && intact) s.lines.push({ pen: ROOFS, pts: [...hull(a, side, 0.49), ...hull(b, side, 0.49)] });
    }
  }
  for (let i = 0; i < sections.length; i += fine ? 1 : 2) {
    const a = sections[i], h = i % 3 === 0 ? 1.12 : 0.96;
    s.lines.push({ pen: LINEWORK, pts: [hull(a, -1, h), hull(a, -1, 0.4), T.P(a, 0, 0.2), hull(a, 1, 0.4), hull(a, 1, h)].flat() });
  }
  T.plate([[-2.55, 0, 0.25], [-1.84, 0, 0.25], [0.4, 1.4, 9.4], [0.06, 1.4, 8.95], [-0.12, 1.38, 9.65]]);
  T.line([-3.7, 1.1, 8.3], [3.75, 1.25, 7.4]);
  T.plate([[-2.8, 1.1, 8.14], [3.35, 1.25, 7.45], [2.88, 0.92, 5.15], [1.8, 0.62, 5.9],
    [1.4, 0.72, 4.85], [-0.1, 0.6, 6.05], [-1.55, 0.65, 5.65]]);
  if (fine) {
    s.lines.push({ pen: LINEWORK, pts: [...T.P(0.2, 1.4, 9.3), ...T.P(5.1, 1.3, 4.85), ...hull(10.7, 1, 0.93)] });
    T.line([-8, -1.2, 1.1], [-6.8, -1.4, 4.7], [-6.9, -1.35, 3.8]);
  }
}
