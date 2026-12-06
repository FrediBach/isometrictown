import { describe, expect, test } from 'vitest';
import { activePins, edgePoint, edgeStart, newPin, onEdge, PIN_GROUPS, PIN_KIND_IDS, PIN_KINDS, PIN_RADIUS, pinsKey, placePins, validPins } from '@/image-pins';
import { ENTRIES } from '@/catalogue';
import { classify } from '@/classify';
import { DEFAULT_SETTINGS } from '@/settings';
import { STYLES } from '@/styles';
import { empty, type Building } from '@/tiles';

describe('pins', () => {
  test('every kind places a catalogue entry, and a ground kind names its zone', () => {
    const ids = new Set(ENTRIES.map((e) => e.id));
    expect(PIN_GROUPS.flatMap(g => g.kinds).sort()).toEqual([...PIN_KIND_IDS].sort());
    expect(validPins(PIN_KIND_IDS.map(k => newPin(k, []))).map(p => p.kind)).toEqual(PIN_KIND_IDS);
    for (const k of PIN_KIND_IDS) {
      // Only the seed pin places nothing of its own.
      expect(k === 'seed' || ids.has(PIN_KINDS[k].entry!)).toBe(true);
      expect(PIN_KINDS[k].stage === 'zone').toBe(!!PIN_KINDS[k].zone);
    }
  });

  test('broken pins from a link are dropped or mended', () => {
    const pins = validPins([
      { id: 'p1', kind: 'worship', x: 0.5, y: 0.5, r: 9, feather: -1, off: false },
      { id: 'p1', kind: 'park', x: 0.2, y: 0.3 },
      { kind: 'unknown', x: 0.5, y: 0.5 },
      { kind: 'wood', x: 'left', y: 0.5 },
      null,
    ]);
    expect(pins).toEqual([
      { id: 'p1', kind: 'worship', x: 0.5, y: 0.5, r: PIN_RADIUS[1], feather: 0, off: false },
      { id: 'p2', kind: 'park', x: 0.2, y: 0.3, r: 0.06, feather: 0, off: false },
    ]);
    expect(validPins('nonsense')).toEqual([]);
  });

  test('each stage is keyed only on its own pins, and hidden pins key nothing', () => {
    const church = newPin('worship', []);
    const park = { ...newPin('park', [church]), x: 0.3 };
    expect(pinsKey([church, park], 'zone')).toBe(pinsKey([park], 'zone'));
    expect(pinsKey([church, park], 'build')).toBe('');
    expect(pinsKey([{ ...park, off: true }], 'zone')).toBe('');
    expect(activePins([{ ...park, off: true }])).toEqual([]);
  });

  test('a pin lands where its picture point shows on the sheet, with its circle on the picture’s shorter side', () => {
    const placed = { x: 10, y: 20, w: 200, h: 100, ppm: 2 };
    const cam = { ground: (sx: number, sy: number): [number, number] => [sx * 10, -sy * 10], rect: [10, 20, 210, 120] as [number, number, number, number] };
    const [p] = placePins([{ ...newPin('park', []), x: 0.25, y: 0.5, r: 0.1, feather: 0.05 }], cam, placed, 400, 200);
    expect(p).toMatchObject({ sx: 60, sy: 70, sr: 10, sf: 5, x: 600, y: -700 });
    expect(placePins([newPin('worship', [])], cam, placed, 400, 200)[0].sr).toBe(0);
  });
});

describe('edge pins', () => {
  const rect = [10, 20, 210, 120];
  const placed = { x: 10, y: 20, w: 200, h: 100, ppm: 2 };

  test('a road or railway pin keeps to the nearest edge of the drawing, other pins stay where they are', () => {
    expect(edgePoint(rect, 30, 70)).toEqual({ sx: 10, sy: 70, nx: -1, ny: 0 });
    expect(edgePoint(rect, 150, 115)).toEqual({ sx: 150, sy: 120, nx: 0, ny: 1 });
    expect(edgePoint(rect, 400, -50)).toMatchObject({ sx: 210, sy: 20 });
    expect(onEdge({ ...newPin('road', []), x: 0.9, y: 0.5 }, rect, placed, 400, 200)).toMatchObject({ x: 1, y: 0.5 });
    const church = { ...newPin('worship', []), x: 0.9, y: 0.5 };
    expect(onEdge(church, rect, placed, 400, 200)).toBe(church);
  });

  test('a new edge pin starts on the left, and its partner across the drawing from it', () => {
    expect(edgeStart('rail', [], rect, placed, 400, 200)).toEqual([0, 0.5]);
    const first = { ...newPin('rail', []), x: 0.3, y: 0 };
    expect(edgeStart('rail', [first], rect, placed, 400, 200)).toEqual([0.7, 1]);
    expect(edgeStart('rail', [first, { ...first, id: 'p2' }], rect, placed, 400, 200)).toEqual([0, 0.5]);
  });

  test('a placed edge pin stands on the edge, with the way out of the drawing on the ground', () => {
    const cam = { ground: (sx: number, sy: number): [number, number] => [sx * 10, -sy * 10], rect: rect as [number, number, number, number] };
    const [p] = placePins([{ ...newPin('road', []), x: 0.5, y: 0.9 }], cam, placed, 400, 200);
    expect(p).toMatchObject({ sx: 110, sy: 120, x: 1100, y: -1200, out: [0, -1] });
  });
});

describe('seed pins', () => {
  test('a seed pin keeps its seed through a link, and only a seed pin carries one', () => {
    const [seed, church] = validPins([
      { id: 's1', kind: 'seed', x: 0.4, y: 0.6, seed: 123456.7 },
      { id: 'c1', kind: 'worship', x: 0.4, y: 0.6, seed: 9 },
    ]);
    expect(seed.seed).toBe(99999);
    expect(church).not.toHaveProperty('seed');
    expect(validPins([{ kind: 'seed', x: 0.5, y: 0.5 }])[0].seed).toBe(1);
    expect(newPin('seed', [], 0.5, 0.5, 42).seed).toBe(42);
    expect(newPin('park', [], 0.5, 0.5, 42)).not.toHaveProperty('seed');
  });

  test('a new seed redoes the buildings, and nothing else', () => {
    const a = newPin('seed', [], 0.5, 0.5, 7);
    expect(pinsKey([a], 'build')).not.toBe(pinsKey([{ ...a, seed: 8 }], 'build'));
    expect(pinsKey([a], 'site')).toBe('');
  });

  test('the building under a seed pin is made with its seed, through shuffles of the drawing’s', () => {
    const house = (x: number): Building => ({ shape: [{ pts: [x, 0, x + 10, 0, x + 10, 8, x, 8], seam: new Uint8Array(4) }], h: 7, min: 0 });
    const own = (seed: number) => {
      const town = empty();
      town.buildings = [house(0), house(40)];
      town.seeds = [{ x: 5, y: 4, seed: 777 }];
      classify(town, STYLES.central, { ...DEFAULT_SETTINGS, seed }, (x, y) => [Math.round(x), Math.round(y)]);
      return town.buildings.map((b) => b.info!.own);
    };
    expect(own(1)).toEqual([777, 1]);
    expect(own(2)).toEqual([777, 2]);
  });
});
