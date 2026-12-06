import { newMask, type ImageMask, type MaskShape } from '@/image-masks';
import type { Label } from '@/image-tone';
import { hash, sequence } from '@/rng';

const FIXTURES = ['gradient', 'disc', 'bands', 'stripes', 'cross', 'landscape'];
const BUILT: readonly Label[] = ['works', 'suburb', 'rows', 'old', 'blocks', 'towers'];
const OPEN: readonly Label[] = ['water', 'field', 'park', 'wood', 'allot', 'meadow', 'plaza', 'sand'];
const SHAPES: readonly MaskShape[] = ['ellipse', 'rect', 'polygon'];

/** Three repeatable masks per picture: a built district, open ground and a softer overlapping preference. */
export function zoningMasks(caseId: string, seed: number, w: number, h: number): ImageMask[] {
  const key = hash(...Array.from(caseId, c => c.charCodeAt(0))) * 2 ** 32;
  const pick = sequence(hash(key, seed) * 2 ** 32);
  // Rotate the land uses so the six reference drawings exercise every built zone at each seed.
  const fixture = FIXTURES.indexOf(caseId);
  const offset = (fixture < 0 ? key : fixture) + ((seed - 1) >>> 0);
  const zones = [BUILT[offset % BUILT.length], OPEN[offset % OPEN.length], OPEN[(offset + 5) % OPEN.length]];
  const shapes = Math.floor(pick() * SHAPES.length);
  const left = pick() < 0.5;
  const x = 0.24 + 0.14 * pick(), y = 0.31 + 0.38 * pick();
  const masks: ImageMask[] = [];
  for (const [i, zone] of zones.entries()) {
    const shape = SHAPES[(i + shapes) % SHAPES.length];
    const mask = newMask(shape, masks, w, h);
    const u = i === 0 ? x : i === 1 ? 0.65 + 0.12 * pick() : 0.42 + 0.14 * pick();
    const cx = left ? u : 1 - u, cy = i === 0 ? y : 0.28 + 0.44 * pick();
    const rx = 0.13 + 0.08 * pick(), ry = 0.18 + 0.09 * pick();
    if (shape === 'polygon') {
      const turn = pick() * Math.PI;
      // Points in angular order give a simple outline, with one shallow indentation.
      mask.pts = [];
      for (let k = 0; k < 7; k++) {
        const angle = turn + (k + 0.3 * pick()) * Math.PI * 2 / 7;
        const radius = k === 3 ? 0.5 : 0.8 + 0.2 * pick();
        mask.pts.push(cx + rx * radius * Math.cos(angle), cy + ry * radius * Math.sin(angle));
      }
    } else {
      mask.angle = 90 * pick() - 45;
      mask.pts = [cx, cy, rx, ry];
    }
    mask.zone = zone;
    mask.round = 0.35 * pick();
    mask.feather = 0.03 + 0.06 * pick();
    mask.amount = i === 2 ? 0.35 + 0.45 * pick() : 1;
    masks.push(mask);
  }
  return masks;
}
