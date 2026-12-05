/**
 * Measures what each zone label lays down: a town of one label, level and warmth everywhere,
 * drawn with the real renderer, and each pen's coverage over the middle of the sheet. The
 * numbers go into `MATERIALS` in `src/image-tone.ts`. `npm run calibrate` drives it through
 * `lab/calibrate.mjs`. This is the first step of the calibration in docs/plans/image-mode.md §7.3:
 * one scale and tilt for now.
 */
import { Camera } from '../src/camera';
import { Frame } from '../src/geo';
import { drawnAs, imageBuild, imageLayout, imageRegion, imageScene, imageTown } from '../src/image';
import type { PlacedPin } from '../src/image-pins';
import { readImage } from '../src/image-read';
import { predict } from '../src/image-tune';
import { blur, BUILT, coverage, LABELS, MATERIALS, SITE_LOOKS, type Label, type Material, type SiteLook } from '../src/image-tone';
import type { Zones } from '../src/image-zones';
import { reachHeight, render } from '../src/render';
import { plan, toSvg } from '../src/plot';
import { DEFAULT_SETTINGS, type Settings } from '../src/settings';
import { STYLES } from '../src/styles';
import { paint, PICTURES } from '../test/support/pictures';

export { LABELS, SITE_LOOKS };

/** The settings swatches are drawn with: image mode as it starts, on A4 with no margin notes. */
export function swatchSettings(scale: number, tilt: number): Settings {
  return drawnAs({ ...structuredClone(DEFAULT_SETTINGS), source: 'image', scale, tilt, sheet: 'a4', power: false, marginalia: false, frame: false });
}

/** Mean coverage of each pen over the middle of a sheet of one label. */
export function swatch(label: Label, level: number, warmth: number, scale = 2500, tilt = 40): number[] {
  const set = swatchSettings(scale, tilt);
  const cam = new Camera(set);
  const frame = new Frame(set.center);
  const box = cam.region(reachHeight(set));
  const pad = 400;
  const cell = 8;
  const W = Math.ceil((box[2] - box[0] + 2 * pad) / cell);
  const H = Math.ceil((box[3] - box[1] + 2 * pad) / cell);
  const zones: Zones = { x0: box[0] - pad, y0: box[1] - pad, cell, W, H, label: new Uint8Array(W * H).fill(LABELS.indexOf(label)), level: new Float32Array(W * H).fill(level), warmth: new Float32Array(W * H).fill(warmth), sp: new Int32Array(W * H) };
  const region = imageRegion(set);
  // A flat grey picture: no lines and no orientation for the streets to follow.
  const target = readImage(paint('Flat', () => [128, 128, 128]), set, cam.rect);
  const { town } = imageTown(zones, target, set, cam, frame, box, STYLES[region.style]);
  const drawing = render(town, set, frame, STYLES[region.style], undefined, region.left, null, target);
  // The middle of the drawing area, clear of anything odd at its edges.
  const [x0, y0, x1, y1] = cam.rect;
  const g = { x0: x0 + (x1 - x0) * 0.2, y0: y0 + (y1 - y0) * 0.2, cell: 0.5, W: Math.floor(((x1 - x0) * 0.6) / 0.5), H: Math.floor(((y1 - y0) * 0.6) / 0.5) };
  return coverage(drawing.pens, g, set.penWidth).map((c) => c.reduce((a, v) => a + v, 0) / c.length);
}

/** The landuse class each kind of site is drawn as. */
const SITE_CLS: Record<SiteLook, string> = { football: 'pitch', tennis: 'pitch', basketball: 'pitch', track: 'track', pool: 'swimming_pool', parking: 'parking', cemetery: 'cemetery', playground: 'playground', orchard: 'orchard', vineyard: 'vineyard' };

/**
 * Mean coverage of each pen over the footprints of one kind of site (§3.7 of
 * docs/plans/image-auto-placement.md): pins of that kind on a grid over a meadow, each standing
 * on ground of its own, drawn by the real renderer, measured over every site that was made.
 */
export function siteSwatch(kind: SiteLook, scale = 2500, tilt = 40, keep = false): { cov: number[]; sites: number; svg?: string; at: [number, number][] } {
  const set = { ...swatchSettings(scale, tilt), imageAmenities: 0 };
  const cam = new Camera(set);
  const frame = new Frame(set.center);
  const box = cam.region(reachHeight(set));
  const pad = 400;
  const cell = 8;
  const W = Math.ceil((box[2] - box[0] + 2 * pad) / cell);
  const H = Math.ceil((box[3] - box[1] + 2 * pad) / cell);
  // Crops are planted over fields, as one pin wide enough to take them all asks; car parks need a
  // street to drive in from, so they stand among low suburbs; everything else on meadow.
  const crop = kind === 'orchard' || kind === 'vineyard';
  const label = crop ? 'field' : kind === 'parking' ? 'suburb' : 'meadow';
  const zones: Zones = { x0: box[0] - pad, y0: box[1] - pad, cell, W, H, label: new Uint8Array(W * H).fill(LABELS.indexOf(label)), level: new Float32Array(W * H), warmth: new Float32Array(W * H).fill(1), sp: new Int32Array(W * H) };
  const region = imageRegion(set);
  const style = STYLES[region.style];
  const target = readImage(paint('Flat', () => [128, 128, 128]), set, cam.rect);
  // Pins far enough apart that each finds ground of its own.
  const [x0, y0, x1, y1] = cam.rect;
  const step = Math.max(12, 150 * cam.s);
  const pins: PlacedPin[] = [];
  if (crop) {
    const [x, y] = cam.ground((x0 + x1) / 2, (y0 + y1) / 2);
    pins.push({ id: 'p0', kind, sx: (x0 + x1) / 2, sy: (y0 + y1) / 2, sr: 2 * Math.hypot(x1 - x0, y1 - y0), sf: 0, x, y });
  } else for (let sy = y0 + (y1 - y0) * 0.15; sy < y1 - (y1 - y0) * 0.15; sy += step)
    for (let sx = x0 + (x1 - x0) * 0.15; sx < x1 - (x1 - x0) * 0.15; sx += step) {
      const [x, y] = cam.ground(sx, sy);
      pins.push({ id: `p${pins.length}`, kind, sx, sy, sr: 0, sf: 0, x, y });
    }
  const layout = imageLayout(zones, target, set, cam, frame, box, style, undefined, undefined, pins);
  const { town } = imageBuild(layout, target, set, cam, undefined, false, undefined, undefined, pins);
  const drawing = render(town, set, frame, style, undefined, region.left, null, target);
  const g = { x0, y0, cell: 0.5, W: Math.floor((x1 - x0) / 0.5), H: Math.floor((y1 - y0) / 0.5) };
  const cov = coverage(drawing.pens, g, set.penWidth);
  const sum = [0, 0, 0, 0, 0];
  let n = 0;
  const at: [number, number][] = [];
  // A crop over the middle of the sheet, clear of anything odd at its edges; a site over its own footprint.
  const middle = [g.x0 + g.W * g.cell * 0.2, g.y0 + g.H * g.cell * 0.2, g.x0 + g.W * g.cell * 0.8, g.y0 + g.H * g.cell * 0.2, g.x0 + g.W * g.cell * 0.8, g.y0 + g.H * g.cell * 0.8, g.x0 + g.W * g.cell * 0.2, g.y0 + g.H * g.cell * 0.8];
  const rings = crop ? [middle] : town.landuse.filter(a => a.sitePin && a.cls === SITE_CLS[kind]).map(a => {
    const ring = a.shape[0].pts, sheet: number[] = [];
    for (let k = 0; k < ring.length; k += 2) sheet.push(cam.sx(ring[k], ring[k + 1]), cam.sy(ring[k], ring[k + 1], 0));
    return sheet;
  });
  const sites = crop ? town.cover.filter(a => a.cls === kind).length : rings.length;
  for (const sheet of rings) {
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (let k = 0; k < sheet.length; k += 2) {
      bx0 = Math.min(bx0, sheet[k]); bx1 = Math.max(bx1, sheet[k]);
      by0 = Math.min(by0, sheet[k + 1]); by1 = Math.max(by1, sheet[k + 1]);
    }
    at.push([(bx0 + bx1) / 2, (by0 + by1) / 2]);
    for (let j = Math.max(0, Math.floor((by0 - g.y0) / g.cell)); j <= Math.min(g.H - 1, Math.floor((by1 - g.y0) / g.cell)); j++)
      for (let i = Math.max(0, Math.floor((bx0 - g.x0) / g.cell)); i <= Math.min(g.W - 1, Math.floor((bx1 - g.x0) / g.cell)); i++) {
        if (!inside(sheet, g.x0 + (i + 0.5) * g.cell, g.y0 + (j + 0.5) * g.cell)) continue;
        for (let p = 0; p < 5; p++) sum[p] += cov[p][j * g.W + i];
        n++;
      }
  }
  return { cov: sum.map((v) => (n ? v / n : 0)), sites, at, svg: keep ? toSvg(plan(drawing.pens, set).pens, set, cam.sheet) : undefined };
}

/** Whether a point lies inside a ring of flat x, y pairs. */
function inside(ring: number[], x: number, y: number): boolean {
  let at = false;
  for (let a = 0, b = ring.length - 2; a < ring.length; b = a, a += 2)
    if ((ring[a + 1] > y) !== (ring[b + 1] > y) && x < ((ring[b] - ring[a]) * (y - ring[a + 1])) / (ring[b + 1] - ring[a + 1]) + ring[a]) at = !at;
  return at;
}

/**
 * Fit the materials at one scale to real towns (§7.3 step 4): draw each picture, measure each
 * pen's ink where every predictor cell shows, and solve by least squares for the materials that
 * predict it best, both sides blurred over `blurMm` so ink drawn a little off its lot (walls,
 * roofs, shadows) still counts for it. The uniform swatches are the prior, weighted by `alpha`,
 * so a label the pictures barely have keeps its swatch.
 */
export function fit(scale: number, names: string[], alpha = 0.02, blurMm = 2): Record<Label, Material> {
  const prior = MATERIALS[40][scale];
  // Features: per built label lo·warm, hi·warm, flatLo·flat, flatHi·flat; per other label one.
  const slots: { label: Label; part: keyof Material }[] = [];
  for (const label of LABELS) {
    if (BUILT.has(label)) for (const part of ['lo', 'hi', 'flatLo', 'flatHi'] as const) slots.push({ label, part });
    else slots.push({ label, part: 'lo' });
  }
  const F = slots.length;
  const first = new Map<Label, number>();
  slots.forEach((s, i) => first.has(s.label) || first.set(s.label, i));
  const XtX = new Float64Array(F * F);
  const Xty = [0, 1, 2, 3, 4].map(() => new Float64Array(F));
  let count = 0;
  for (const name of names) {
    const pic = PICTURES[name]();
    // As the likeness lab draws it: image mode as it starts, on A3.
    const scene = imageScene(pic, { ...structuredClone(DEFAULT_SETTINGS), source: 'image', image: pic.id, imageName: pic.name, scale, tilt: 40, power: false, sheet: 'a3' });
    const p = predict(structuredClone(scene.blocks), scene.zones, scene.target, scene.cam, scene.set, scene.box);
    const drawing = render(scene.town, scene.set, scene.frame, scene.style, undefined, scene.region.left, null, scene.target);
    const t = scene.target;
    const real = coverage(drawing.pens, { x0: t.x0, y0: t.y0, cell: t.cell, W: t.W, H: t.H }, scene.set.penWidth);
    for (const plane of real) blur(plane, t.W, t.H, blurMm / t.cell);
    const n = p.W * p.H;
    const planes = slots.map(() => new Float32Array(n));
    for (let c = 0; c < n; c++) {
      const li = p.owner[c];
      const zc = p.ground[c];
      const [label, level, warmth] = li >= 0 ? [p.lots[li].label, p.lots[li].level, p.lots[li].warmth] : zc >= 0 ? [LABELS[scene.zones.label[zc]], scene.zones.level[zc], scene.zones.warmth[zc]] : [null, 0, 0];
      if (!label) continue;
      const f = first.get(label)!;
      if (BUILT.has(label)) {
        planes[f][c] = (1 - level) * warmth;
        planes[f + 1][c] = level * warmth;
        planes[f + 2][c] = (1 - level) * (1 - warmth);
        planes[f + 3][c] = level * (1 - warmth);
      } else planes[f][c] = 1;
    }
    for (const plane of planes) blur(plane, p.W, p.H, blurMm / p.cellMm);
    const x = new Float64Array(F);
    for (let c = 0; c < n; c++) {
      const at = p.at[c];
      if (at < 0 || p.weight[c] <= 0) continue;
      for (let i = 0; i < F; i++) x[i] = planes[i][c];
      for (let i = 0; i < F; i++) {
        if (!x[i]) continue;
        for (let j = 0; j < F; j++) XtX[i * F + j] += x[i] * x[j];
        for (let k = 0; k < 5; k++) Xty[k][i] += x[i] * real[k][at];
      }
      count++;
    }
  }
  // Ridge towards the swatches, then solve each pen.
  const m0 = (s: (typeof slots)[number]) => prior[s.label][s.part] ?? prior[s.label].lo;
  const out = {} as Record<Label, Material>;
  for (const label of LABELS) out[label] = BUILT.has(label) ? { lo: [], hi: [], flatLo: [], flatHi: [] } : { lo: [], hi: [] };
  for (let k = 0; k < 5; k++) {
    const A = Float64Array.from(XtX);
    const b = Float64Array.from(Xty[k]);
    for (let i = 0; i < F; i++) {
      A[i * F + i] += alpha * count / F;
      b[i] += ((alpha * count) / F) * m0(slots[i])[k];
    }
    const m = solve(A, b, F);
    slots.forEach((s, i) => {
      const v = Math.max(0, m[i]);
      const mat = out[s.label];
      (mat[s.part] as number[])[k] = v;
      if (!BUILT.has(s.label)) mat.hi[k] = v;
    });
  }
  return out;
}

/** Gaussian elimination with partial pivoting: A x = b for an n × n system. */
function solve(A: Float64Array, b: Float64Array, n: number): Float64Array {
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r * n + c]) > Math.abs(A[p * n + c])) p = r;
    if (p !== c) {
      for (let j = 0; j < n; j++) [A[c * n + j], A[p * n + j]] = [A[p * n + j], A[c * n + j]];
      [b[c], b[p]] = [b[p], b[c]];
    }
    const d = A[c * n + c] || 1e-12;
    for (let r = c + 1; r < n; r++) {
      const f = A[r * n + c] / d;
      if (!f) continue;
      for (let j = c; j < n; j++) A[r * n + j] -= f * A[c * n + j];
      b[r] -= f * b[c];
    }
  }
  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let v = b[r];
    for (let j = r + 1; j < n; j++) v -= A[r * n + j] * x[j];
    x[r] = v / (A[r * n + r] || 1e-12);
  }
  return x;
}
