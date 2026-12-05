/**
 * How the town's own sites are weighed against the picture (§3.7 of
 * docs/plans/image-auto-placement.md): the look of a kind, its outline, and the cues and playing
 * fields the picture shows.
 */
import { expect, test } from 'vitest';
import { Camera } from '@/camera';
import { SITE_SIZE } from '@/image-amenities';
import { fieldGround, fieldHints, SiteFit, toneOfInk } from '@/image-cues';
import { fitImage, toSheet } from '@/image-fit';
import { DARKEST, readImage } from '@/image-read';
import { pointInRing, ringArea } from '@/geo';
import { hash } from '@/rng';
import { DEFAULT_SETTINGS, type Settings } from '@/settings';
import { corners } from '@/shape';
import { paint } from '../support/pictures';

const set: Settings = { ...structuredClone(DEFAULT_SETTINGS), source: 'image', scale: 2500, tilt: 40, sheet: 'a3', power: false };
const cam = new Camera(set);
const W = 300, H = 200;
const PALE: [number, number, number] = [228, 240, 212], GREEN: [number, number, number] = [125, 195, 100];
const [half, deep] = SITE_SIZE.football;
/** Decisions for a seed, as image mode keys them to the ground. */
const seeded = (seed: number) => (x: number, y: number, salt: number) => hash(Math.round(x), Math.round(y), seed, salt);

/** A picture of one rectangle about a pitch's size, turned `turn` in the picture, at (`cu`, `cv`), and where it lies on the ground. */
function field(inside: [number, number, number], outside: [number, number, number], turn = 0.5, cu = 0.5, cv = 0.5) {
  const pic = paint('Field', (u, v) => {
    const x = (u - cu) * W, y = (v - cv) * H, c = Math.cos(turn), s = Math.sin(turn);
    return Math.abs(x * c + y * s) < 0.035 * W && Math.abs(-x * s + y * c) < 0.022 * H ? inside : outside;
  });
  const placed = fitImage(cam.rect, W, H, set.imageFit, set.imageFocus);
  const [sx, sy] = toSheet(placed, cu * W, cv * H);
  const [x, y] = cam.ground(sx, sy);
  // The way its long sides run, brought onto the ground.
  const [ax, ay] = cam.ground(sx + Math.cos(turn), sy + Math.sin(turn));
  const len = Math.hypot(ax - x, ay - y);
  return { target: readImage(pic, set, cam.rect), x, y, ux: (ax - x) / len, uy: (ay - y) / len };
}
const ring = (x: number, y: number, ux: number, uy: number) => corners({ cx: x, cy: y, ux, uy, L: 2 * half, w: 2 * deep });
/** The angle between two ways on the ground, regardless of direction, in degrees. */
const between = (a: { ux: number; uy: number }, b: { ux: number; uy: number }) => (Math.acos(Math.min(1, Math.abs(a.ux * b.ux + a.uy * b.uy))) * 180) / Math.PI;

test('ink is weighed as the target weighs tone: bare paper is 1 and the darkest a town gets is 0', () => {
  expect(toneOfInk([0, 0, 0, 0, 0])).toBeCloseTo(1);
  expect(toneOfInk([0, 0, 0, 0, DARKEST])).toBeCloseTo(0);
  // Two pens over each other darken the paper more than either alone.
  expect(toneOfInk([0.2, 0, 0, 0, 0.2])).toBeLessThan(toneOfInk([0, 0, 0, 0, 0.2]));
});

test("a pale rectangle shows a pitch's look most plainly where it lies, and along it", () => {
  const f = field(PALE, GREEN);
  const fit = new SiteFit(f.target, cam, undefined, set.scale, set.tilt, () => 0.6);
  const along = fit.measure('football', ring(f.x, f.y, f.ux, f.uy));
  const across = fit.measure('football', ring(f.x, f.y, -f.uy, f.ux));
  const off = fit.measure('football', ring(f.x + 150, f.y, f.ux, f.uy));
  expect(along.look).toBeGreaterThan(0.5);
  expect(along.look).toBeGreaterThan(across.look);
  expect(off.look).toBe(0);
  // Its touchlines run along the picture's edges.
  expect(along.outline).toBeGreaterThan(fit.outline(ring(f.x, f.y, -f.uy, f.ux)));
  expect(fit.fit('football', ring(f.x, f.y, f.ux, f.uy))).toBeGreaterThan(fit.fit('football', ring(f.x + 150, f.y, f.ux, f.uy)));
});

test("a dark rectangle doesn't show a pale kind's look, so the picture only counts against it", () => {
  const f = field([60, 60, 60], [235, 235, 235]);
  const fit = new SiteFit(f.target, cam, undefined, set.scale, set.tilt, () => 0.6);
  const m = fit.measure('football', ring(f.x, f.y, f.ux, f.uy));
  expect(m.look).toBe(0);
  expect(m.gain).toBeLessThanOrEqual(0);
  expect(fit.fields([half, deep])).toEqual([]);
});

test('the cues find a pale rectangle and the way it lies, and it counts as a playing field', () => {
  const f = field(PALE, GREEN, -0.5, 0.4, 0.6);
  const fit = new SiteFit(f.target, cam, undefined, set.scale, set.tilt, () => 0.6);
  const cues = fit.cues('football', [half, deep]);
  const cue = cues.find((c) => Math.hypot(c.x - f.x, c.y - f.y) < 15)!;
  expect(cue).toBeDefined();
  expect(between(fit.axisOf(cue, [half, deep])!, f)).toBeLessThan(15);
  // The same cues every time.
  const where = (c: { x: number; y: number; strength: number }) => [c.x, c.y, c.strength];
  expect(new SiteFit(f.target, cam, undefined, set.scale, set.tilt, () => 0.6).cues('football', [half, deep]).map(where)).toEqual(cues.map(where));
  const fields = fit.fields([half, deep]);
  expect(fields).toHaveLength(1);
  expect(Math.hypot(fields[0].x - f.x, fields[0].y - f.y)).toBeLessThan(15);
  // As a zone hint, it leans its ground to park as far as Likeness lets the picture count.
  const [hint] = fieldHints(f.target, cam, set.scale, set.tilt, () => 0.6, [half, deep], seeded(1));
  expect(hint.label).toBe('park');
  expect(hint.pull).toBeGreaterThan(0);
  expect(fieldHints(f.target, cam, set.scale, set.tilt, () => 0, [half, deep], seeded(1))).toEqual([]);
});

test("a field's ground is the seed's own, and always holds the patch the picture shows", () => {
  const f = field(PALE, GREEN, -0.5, 0.4, 0.6);
  const [found] = new SiteFit(f.target, cam, undefined, set.scale, set.tilt, () => 0.6).fields([half, deep]);
  const patch = corners(found.patch);
  const grounds = [...Array(40).keys()].map((seed) => fieldGround(found, seeded(seed)));
  // The same seed gives the same ground.
  expect(fieldGround(found, seeded(3))).toEqual(grounds[3]);
  for (const g of grounds) for (let i = 0; i < 8; i += 2) expect(pointInRing(patch[i], patch[i + 1], g)).toBe(true);
  // Seeds give it other sizes, proportions and turns, and cut a corner off some.
  const areas = grounds.map((g) => Math.abs(ringArea(g)));
  expect(Math.max(...areas) / Math.min(...areas)).toBeGreaterThan(1.6);
  const way = (g: number[]) => Math.atan2(g[3] - g[1], g[2] - g[0]);
  expect(new Set(grounds.map((g) => way(g).toFixed(2))).size).toBeGreaterThan(20);
  const cut = grounds.filter((g) => g.length > 8).length;
  expect(cut).toBeGreaterThan(10);
  expect(cut).toBeLessThan(40);
});

test('a pale band, open at its ends, or a crossing of pale streets is no playing field', () => {
  const band = readImage(paint('Band', (_u, v) => (Math.abs(v - 0.5) < 0.03 ? PALE : GREEN)), set, cam.rect);
  expect(new SiteFit(band, cam, undefined, set.scale, set.tilt, () => 0.6).fields([half, deep])).toEqual([]);
  const cross = readImage(paint('Cross', (u, v) => (Math.abs(u - 0.5) < 0.03 || Math.abs(v - 0.45) < 0.045 ? [250, 250, 250] : [120, 120, 120])), set, cam.rect);
  expect(new SiteFit(cross, cam, undefined, set.scale, set.tilt, () => 0.6).fields([half, deep])).toEqual([]);
});
