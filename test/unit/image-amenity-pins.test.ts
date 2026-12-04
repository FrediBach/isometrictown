import { describe, expect, test } from 'vitest';
import { Camera } from '@/camera';
import { IMAGE_DEFAULTS } from '@/app/model';
import { amenitiesOf } from '@/image-amenities';
import { Footprints, Ground, ringsMeet } from '@/image-check';
import type { PlacedPin } from '@/image-pins';
import { LABELS, type Label } from '@/image-tone';
import { Frame } from '@/geo';
import { render } from '@/render';
import { DEFAULT_SETTINGS, type Settings } from '@/settings';
import { STYLES } from '@/styles';
import { empty, type Shape, type Town } from '@/tiles';

const rect = (x0: number, y0: number, x1: number, y1: number): Shape => [
  { pts: [x0, y0, x1, y0, x1, y1, x0, y1], seam: new Uint8Array(4) },
];

const pin = (kind: PlacedPin['kind'], x = 0, y = 16, id = 'p1'): PlacedPin =>
  ({ kind, id, x, y, sx: 0, sy: 0, sr: 0, sf: 0 });

/** Make the town draw only the amenities the pins requested. */
function place(town: Town, label: Label, ...pins: PlacedPin[]) {
  const z = { x0: -200, y0: -200, W: 1, H: 1, cell: 400, label: Uint8Array.of(LABELS.indexOf(label)), level: new Float32Array(1), warmth: new Float32Array(1), sp: new Int32Array(1) };
  const laid = new Footprints();
  for (const b of town.buildings) laid.add(b.shape[0].pts);
  return amenitiesOf(town, { pins, z, cam: new Camera({ ...DEFAULT_SETTINGS, bearing: 0 }), cores: [], set: { likeness: 0.6, scale: 1000 }, ground: new Ground(town), laid, vary: () => 1 });
}

/** The entries that reach the pens, at a scale where these sites have room for their details. */
function strokes(town: Town, imageDefaults = false) {
  town.nearby = { ...town.nearby, pois: town.pois, landuse: town.landuse, ways: town.ways };
  const set: Settings = { ...DEFAULT_SETTINGS, ...(imageDefaults ? IMAGE_DEFAULTS : {}), source: 'image', bearing: 0, trees: 0 };
  const tally = new Map<string, number[][]>();
  render(town, set, new Frame(set.center), STYLES.central, undefined, false, tally);
  return tally;
}

describe('pinned amenities', () => {
  test('the selected sport and playground reach the plotter as separate sites on park ground', () => {
    const town = empty();
    town.green.push(rect(-140, 0, 140, 120));
    town.ways.push({ pts: [-150, 0, 150, 0], kind: 'path', cls: 'footway', width: 0 });
    const pins = [pin('track', -70, 28), pin('tennis', -10, 16, 'p2'), pin('basketball', 35, 16, 'p3'), pin('playground', 35, 16, 'p4')];
    expect(place(town, 'park', ...pins)).toEqual(pins.map(p => p.id));
    expect(town.landuse.map(a => a.cls)).toEqual(['track', 'pitch', 'pitch', 'playground']);
    expect(town.pois.map(p => p.sub)).toEqual(['tennis', 'basketball']);
    for (let i = 0; i < town.landuse.length; i++)
      for (const earlier of town.landuse.slice(0, i)) expect(ringsMeet(earlier.shape[0].pts, town.landuse[i].shape[0].pts)).toBe(false);
    const ink = strokes(town);
    for (const sport of ['track', 'tennis', 'basketball']) expect(ink.has('ground/pitches/' + sport)).toBe(true);
    expect(ink.get('ground:playgrounds')?.length).toBeGreaterThan(0);
  });

  test('a main road serves a shelter, forecourt and a shop, with one pin per shop front', () => {
    const town = empty();
    // A long main road can be encoded as a chain of short segments.
    const pts = Array.from({ length: 81 }, (_, i) => [-100 + i * 2.5, 0]).flat();
    town.ways.push({ pts, kind: 'road', cls: 'secondary', width: 8 });
    town.buildings.push({ shape: rect(-28, 8, -12, 20), min: 0, h: 9 });
    town.tagged.push({ x: -20, y: 14, building: 'terrace', from: 'image' });
    const made = place(town, 'works', pin('shop', -15, 9), pin('shop', -15, 9, 'p2'), pin('bus', 0, 6, 'p3'), pin('fuel', 40, 14, 'p4'));
    expect(made).toEqual(['p1', 'p3', 'p4']);
    expect(town.pois.map(p => p.cls)).toEqual(['shop', 'bus', 'fuel']);
    const ink = strokes(town);
    expect([...ink.keys()].some(f => f.endsWith('/shopfront'))).toBe(true);
    expect(ink.has('streets:busStops')).toBe(true);
    expect(ink.has('streets:fuel')).toBe(true);
  });

  test('a shop faces the viewer where both sides of a street have housing', () => {
    const town = empty();
    town.ways.push({ pts: [-100, 0, 100, 0], kind: 'road', cls: 'minor', width: 8 });
    for (const y of [-12, 12]) {
      town.buildings.push({ shape: rect(-8, y - 5, 8, y + 5), min: 0, h: 9 });
      town.tagged.push({ x: 0, y, building: 'terrace', from: 'image' });
    }
    expect(place(town, 'rows', pin('shop', 0, -12))).toEqual(['p1']);
    expect(town.pois[0].y).toBe(12);
  });

  test('a residential street can serve a corner shop, shelter and petrol station at the opening image scale', () => {
    const town = empty();
    town.ways.push({ pts: [-100, 0, 100, 0], kind: 'road', cls: 'minor', width: 8 });
    town.buildings.push({ shape: rect(-28, 8, -12, 20), min: 0, h: 3.2 });
    town.tagged.push({ x: -20, y: 14, building: 'house', roof: 'gabled', from: 'image' });
    expect(place(town, 'suburb', pin('shop', -15, 9), pin('bus', 0, 6, 'p2'), pin('fuel', 40, 14, 'p3'))).toEqual(['p1', 'p2', 'p3']);
    const ink = strokes(town, true);
    expect([...ink.keys()].some(f => f.endsWith('/shopfront'))).toBe(true);
    expect(ink.has('streets:busStops')).toBe(true);
    expect(ink.has('streets:fuel')).toBe(true);
  });

  test('a shelter takes the next visible stretch where a building hides both verges', () => {
    const town = empty();
    town.ways.push({ pts: [-100, 0, 100, 0], kind: 'road', cls: 'minor', width: 8 });
    town.buildings.push({ shape: rect(-15, -20, 15, -9), min: 0, h: 24 });
    town.tagged.push({ x: 0, y: -14, building: 'terrace', from: 'image' });
    expect(place(town, 'rows', pin('bus', 0, 6))).toEqual(['p1']);
    expect(Math.abs(town.pois[0].x)).toBeGreaterThan(15);
    expect(strokes(town, true).has('streets:busStops')).toBe(true);
  });

  test('a walk-in campsite takes an open meadow even when it has no path', () => {
    const town = empty();
    town.cover.push({ cls: 'meadow', shape: rect(-160, -100, 160, 100) });
    expect(place(town, 'meadow', pin('campsite'))).toEqual(['p1']);
    expect(town.pois[0]).toMatchObject({ x: 0, y: 16 });
    expect(strokes(town, true).get('ground:campsites')?.length).toBeGreaterThan(0);
  });

  test('pins with no suitable site or a forecourt blocked on both sides leave no trace', () => {
    const town = empty();
    town.ways.push({ pts: [-40, 0, 40, 0], kind: 'road', cls: 'secondary', width: 8 });
    town.buildings.push({ shape: rect(-60, 11, 60, 16), min: 0, h: 6 }, { shape: rect(-60, -16, 60, -11), min: 0, h: 6 });
    expect(place(town, 'works', pin('fuel'), pin('bus', 400, 400, 'p2'), pin('playground', 12, 16, 'p3'))).toEqual([]);
    expect(town.pois).toHaveLength(0);
    expect(town.landuse).toHaveLength(0);
  });
});
