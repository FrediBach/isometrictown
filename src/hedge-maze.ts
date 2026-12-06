import type { Solid } from './buildings';
import type { Camera } from './camera';
import { LOD, shows } from './lod';
import { sequence } from './rng';
import { GREENERY } from './settings';
import type { local } from './vehicles';

/** Divide a five-by-five garden into passages. Each dividing hedge has one gate, so every cell remains reachable. */
export function hedgeMaze(T: ReturnType<typeof local>, s: Solid, cam: Camera, seed: number): void {
  const roll = sequence(seed), pitch = 5;
  const fine = shows(cam, LOD.attractionDetail, 1.8);
  const hedge = (ax: number, ay: number, bx: number, by: number) => {
    if (ax === bx && ay === by) return;
    const dx = Math.sign(bx - ax), dy = Math.sign(by - ay);
    ax = (ax - 2.5) * pitch;
    ay = (ay - 2.5) * pitch;
    bx = (bx - 2.5) * pitch;
    by = (by - 2.5) * pitch;
    const rim = (w: number, z: number) => [T.P(ax - dy * w, ay + dx * w, z), T.P(bx - dy * w, by + dx * w, z),
      T.P(bx + dy * w, by - dx * w, z), T.P(ax + dy * w, ay - dx * w, z)];
    const foot = rim(0.68, 0), top = rim(0.54, 1.75);
    s.faces.push([top.flat()]);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      s.faces.push([[...foot[i], ...foot[j], ...top[j], ...top[i]]]);
      if (fine && i % 2 === 0) s.lines.push({ pen: GREENERY, pts: [...foot[i], ...foot[j]] });
    }
    s.lines.push(fine ? { pen: GREENERY, pts: top.flat(), closed: true } :
      { pen: GREENERY, pts: [...T.P(ax, ay, 1.75), ...T.P(bx, by, 1.75)] });
  };
  hedge(0, 0, 2, 0);
  hedge(3, 0, 5, 0);
  hedge(5, 0, 5, 5);
  hedge(5, 5, 0, 5);
  hedge(0, 5, 0, 0);
  const divide = (x: number, y: number, w: number, h: number) => {
    if (w < 2 || h < 2) return;
    if (w > h || (w === h && roll() < 0.5)) {
      const k = 1 + Math.floor(roll() * (w - 1)), gate = y + Math.floor(roll() * h);
      hedge(x + k, y, x + k, gate);
      hedge(x + k, gate + 1, x + k, y + h);
      divide(x, y, k, h);
      divide(x + k, y, w - k, h);
    } else {
      const k = 1 + Math.floor(roll() * (h - 1)), gate = x + Math.floor(roll() * w);
      hedge(x, y + k, gate, y + k);
      hedge(gate + 1, y + k, x + w, y + k);
      divide(x, y, w, k);
      divide(x, y + k, w, h - k);
    }
  };
  divide(0, 0, 5, 5);
  T.box(-0.8, 0.8, -0.8, 0.8, 0, 1.25);
  T.plate([[-0.6, 0, 1.25], [0.65, 0, 1.25], [0.5, 0, 2.2]]);
}
