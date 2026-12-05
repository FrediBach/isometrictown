/**
 * The Plan view of an image-mode drawing (`planOf()` and `image-plan.ts`): the zones, tones and
 * settlements it lays over the drawing come from the plan the town was laid out on.
 */
import { expect, test } from 'vitest';
import { Camera } from '@/camera';
import { drawnAs, planOf } from '@/image';
import { BUILT_ZONES, NONE, planCell, ZONES } from '@/image-plan';
import type { Target } from '@/image-read';
import { homesOf } from '@/image-siting';
import { BUILT, LABELS } from '@/image-tone';
import { labelAt, type Zones } from '@/image-zones';
import { DEFAULT_SETTINGS, type Settings } from '@/settings';

/** A scene with water west of x = 0 and old town east of it, and a picture 20% light except down the left tenth of the sheet. */
function scene(more: Partial<Settings> = {}) {
  const set = drawnAs({ ...structuredClone(DEFAULT_SETTINGS), source: 'image', scale: 2500, ...more });
  const cam = new Camera(set);
  const [bx0, by0, bx1, by1] = cam.region(0);
  const cell = 4;
  const W = Math.ceil((bx1 - bx0) / cell), H = Math.ceil((by1 - by0) / cell);
  const label = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) label[j * W + i] = LABELS.indexOf(bx0 + (i + 0.5) * cell < 0 ? 'water' : 'old');
  const zones: Zones = { x0: bx0, y0: by0, cell, W, H, label, level: new Float32Array(W * H).fill(0.75), warmth: new Float32Array(W * H).fill(1), sp: new Int32Array(W * H) };
  const [rx0, ry0, rx1, ry1] = cam.rect;
  const tw = Math.ceil(rx1 - rx0), th = Math.ceil(ry1 - ry0);
  const weight = new Float32Array(tw * th).fill(1);
  for (let j = 0; j < th; j++) for (let i = 0; i < tw / 10; i++) weight[j * tw + i] = 0;
  const target = { x0: rx0, y0: ry0, cell: 1, W: tw, H: th, tone: new Float32Array(tw * th).fill(0.2), weight } as unknown as Target;
  const homes = homesOf(zones, [], (x, y) => cam.panelAtGround(x, y) >= 0);
  return { set, cam, zones, target, homes };
}

test('every zone has a name, a note and a colour, and the built ones are those zoning builds on', () => {
  expect(Object.keys(ZONES).sort()).toEqual([...LABELS].sort());
  for (const l of LABELS) expect(ZONES[l].name && ZONES[l].note && ZONES[l].colour.length === 3).toBeTruthy();
  expect([...BUILT_ZONES].sort()).toEqual([...BUILT].sort());
});

test('the plan holds the zone under each point of the drawing area, and the picture’s tone where there is one', () => {
  const s = scene();
  const plan = planOf(s);
  const [rx0, ry0, rx1, ry1] = s.cam.rect;
  for (const [fx, fy] of [[0.05, 0.5], [0.3, 0.2], [0.5, 0.5], [0.7, 0.9], [0.95, 0.1]]) {
    const sx = rx0 + fx * (rx1 - rx0), sy = ry0 + fy * (ry1 - ry0);
    const c = planCell(plan, sx, sy);
    const [x, y] = s.cam.ground(plan.x0 + (Math.floor((sx - plan.x0) / plan.cell) + 0.5) * plan.cell, plan.y0 + (Math.floor((sy - plan.y0) / plan.cell) + 0.5) * plan.cell);
    expect(plan.labels[plan.label[c]]).toBe(labelAt(s.zones, x, y));
    expect(plan.tone[c]).toBe(fx < 0.1 ? NONE : Math.round(0.2 * 254));
  }
  expect(planCell(plan, rx0 - 1, ry0)).toBe(-1);
  expect(plan.shares.reduce((a, v) => a + v, 0)).toBeCloseTo(1);
  expect(plan.shares[LABELS.indexOf('water')]).toBeGreaterThan(0.1);
  expect(plan.shares[LABELS.indexOf('old')]).toBeGreaterThan(0.1);
});

test('old town draws darker than water, and its settlement is named at its centre', () => {
  const s = scene();
  const plan = planOf(s);
  const inkOf = (name: string) => plan.ink[plan.label.indexOf(LABELS.indexOf(name as never))];
  expect(inkOf('old')).toBeLessThan(inkOf('water'));
  const [rx0, ry0, rx1, ry1] = s.cam.rect;
  const old = planCell(plan, rx0 + 0.8 * (rx1 - rx0), (ry0 + ry1) / 2);
  expect(plan.labels[plan.label[old]]).toBe('old');
  expect(plan.level[old]).toBe(Math.round(0.75 * 255));
  // The old town runs off the plan, so it is a settlement of some rank, and its cells point to it.
  const town = plan.settlements[plan.settlement[old]];
  expect(town.level).toBeGreaterThanOrEqual(1);
  expect(['village', 'small town', 'town', 'city']).toContain(town.rank);
  expect(plan.settlement[plan.label.indexOf(LABELS.indexOf('water'))]).toBe(-1);
});

test('on a set of sheets, the gaps between them hold no zone', () => {
  const s = scene({ panelCols: 2, panelGap: 40 });
  const plan = planOf(s);
  const [, top, right] = s.cam.panels[0];
  const [left, , , bottom] = s.cam.panels[1];
  const mid = (top + bottom) / 2;
  expect(planCell(plan, (right + left) / 2, mid)).toBe(-1);
  expect(planCell(plan, right - 5, mid)).toBeGreaterThanOrEqual(0);
  expect(planCell(plan, left + 5, mid)).toBeGreaterThanOrEqual(0);
});
