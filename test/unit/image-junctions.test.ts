import { expect, test } from 'vitest';
import { controlOf, crossingsAt, crossingsOf, makeRoundabout, schoolApproach, signalsNear } from '@/image-junctions';
import { streetRules, type Graph } from '@/image-streets';
import type { Building, Way } from '@/tiles';

/** A junction at the origin with arms of the given lengths at the given bearings, degrees. */
function junction(arms: [number, number][], cls = 'tertiary'): Graph {
  const nodes = [0, 0];
  const edges: Graph['edges'] = [];
  for (const [deg, len] of arms) {
    const a = (deg * Math.PI) / 180;
    nodes.push(len * Math.cos(a), len * Math.sin(a));
    const end = nodes.length / 2 - 1;
    const pts: number[] = [];
    for (let s = 0; s <= 6; s++) pts.push(((len * s) / 6) * Math.cos(a), ((len * s) / 6) * Math.sin(a));
    edges.push({ a: 0, b: end, pts, cls, main: false });
  }
  return { nodes, edges };
}
const dry = () => false;

test('a crossroads becomes a roundabout: arms cut at the ring, the ring closed, and the streets still keep their rules', () => {
  const g = junction([[0, 80], [90, 80], [180, 80], [270, 80]]);
  const o = makeRoundabout(g, 0, 14, 'tertiary', dry)!;
  expect(o).not.toBeNull();
  const p = o.pts;
  expect(Math.hypot(p[0] - p[p.length - 2], p[1] - p[p.length - 1])).toBeLessThan(1e-9);
  for (let k = 0; k < p.length; k += 2) expect(Math.hypot(p[k], p[k + 1])).toBeCloseTo(14);
  expect(g.edges.filter((e) => e.ring)).toHaveLength(4);
  // Every arm now starts on the ring, and nothing is left at the old junction.
  for (const e of g.edges.filter((e) => !e.ring)) expect(Math.hypot(e.pts[0], e.pts[1])).toBeCloseTo(14);
  expect(g.edges.some((e) => e.a === 0 || e.b === 0)).toBe(false);
  expect(streetRules(g)).toEqual([]);
});

test('a roundabout that would not fit leaves the graph as it was', () => {
  const cases: [[number, number][], (x: number, y: number) => boolean][] = [
    // Water beside it.
    [[[0, 80], [120, 80], [240, 80]], (x) => x > 15],
    // An arm too short to keep a dead end or the next junction far enough off.
    [[[0, 80], [120, 30], [240, 80]], dry],
    // Two arms too close together along the ring.
    [[[0, 80], [28, 80], [180, 80]], dry],
  ];
  for (const [arms, water] of cases) {
    const g = junction(arms);
    const before = structuredClone(g);
    expect(makeRoundabout(g, 0, 14, 'tertiary', water)).toBeNull();
    expect(g).toEqual(before);
  }
});

test('busy junctions are controlled more often than quiet ones', () => {
  const share = (arms: string[], label: 'blocks' | 'suburb', what: string) => {
    let n = 0;
    for (let k = 0; k < 1000; k++) if (controlOf(arms, label, 'central', (k + 0.5) / 1000) === what) n++;
    return n / 1000;
  };
  expect(share(['primary', 'primary', 'secondary', 'secondary'], 'blocks', 'signals')).toBeGreaterThan(share(['minor', 'minor', 'minor'], 'suburb', 'signals'));
  // A style the corpus says nothing of falls back to the pooled habits.
  expect(controlOf(['minor', 'minor', 'minor'], 'suburb', 'no-such-style', 0.999)).toBe('none');
});

test('more roundabouts raises their odds and leaves real rates alone at 0', () => {
  const arms = ['secondary', 'tertiary', 'minor', 'minor'];
  const count = (more: number) => {
    let n = 0;
    for (let k = 0; k < 2000; k++) if (controlOf(arms, 'suburb', 'british', (k + 0.5) / 2000, more) === 'roundabout') n++;
    return n;
  };
  expect(count(0)).toBe([...Array(2000).keys()].filter((k) => controlOf(arms, 'suburb', 'british', (k + 0.5) / 2000) === 'roundabout').length);
  expect(count(0.5)).toBeGreaterThan(count(0));
  expect(count(1)).toBeGreaterThan(3 * count(0));
  // At 200% even a junction of two quiet streets, which real towns never make one, nearly always is.
  expect(controlOf(['minor', 'minor', 'minor'], 'suburb', 'central', 0.9, 2)).toBe('roundabout');
});

test('crossings at a junction with signals have signals, and stand beyond the kerb of the widest street there', () => {
  const ways: Way[] = [
    { pts: [0, 0, 100, 0], kind: 'road', width: 13, cls: 'primary' },
    { pts: [0, 0, -100, 0], kind: 'road', width: 13, cls: 'primary' },
    { pts: [0, 0, 0, 100], kind: 'road', width: 8, cls: 'minor' },
  ];
  const all = crossingsOf(ways, [0, 0], [], () => 'blocks', 'central', () => 0);
  const atJunction = all.filter((c) => Math.hypot(c.x, c.y) < 20);
  expect(atJunction.length).toBe(3);
  for (const c of atJunction) {
    expect(c.kind).toBe('signals');
    expect(Math.hypot(c.x, c.y)).toBeGreaterThanOrEqual(13 / 2 + 2.5 - 1e-9);
  }
});

test('crossing pins claim distinct street sites, keep clear of bridges and displace nearby automatic crossings', () => {
  const way: Way = { pts: [0, 0, 140, 0], kind: 'road', width: 10, cls: 'tertiary' };
  const made: string[] = [];
  const pins = [{ id: 'first', x: 46, y: 2 }, { id: 'same', x: 45, y: 0 }, { id: 'next', x: 90, y: -1 }, { id: 'bridge', x: 45, y: 40 }];
  const found = crossingsOf([way, { ...way, bridge: true, pts: [0, 40, 140, 40] }], [], [], () => 'blocks', 'central', () => 0,
    { pins, reach: 8, made });
  expect(made).toEqual(['first', 'next']);
  expect(found).toEqual([{ x: 45, y: 0, kind: 'zebra', pinned: true }, { x: 90, y: 0, kind: 'zebra', pinned: true }]);
});

test('a crossing can use a short street on the sheet when the nearer street is off the page', () => {
  const road: Way = { pts: [-18, -2, 18, -2], kind: 'road', width: 8, cls: 'minor' };
  const made: string[] = [];
  const crossings = crossingsOf([road, { ...road, pts: [-18, 6, 18, 6] }], [], [], () => 'suburb', 'central', () => 1, {
    pins: [{ id: 'p1', x: 0, y: 0 }], reach: 15, made, onSheet: (_x, y) => y >= 0,
  });
  expect(made).toEqual(['p1']);
  expect(crossings).toEqual([{ x: 0, y: 6, kind: 'zebra', pinned: true }]);
});

test('people cross where they come and go: within reach of the street, clear of its ends and of other crossings', () => {
  const ways: Way[] = [{ pts: [0, 0, 200, 0], kind: 'road', width: 8, cls: 'minor' }];
  // A school 20 m from the street, and two park gates, one at the kerb and one too far back for a crossing of its own.
  const made = crossingsAt(ways, [], [[60, 20], [140, 6, 12], [100, 20, 12]]);
  expect(made.map((c) => [Math.round(c.x), Math.round(c.y)])).toEqual([[60, 0], [140, 0]]);
  expect(made.map(c => c.requestedAt)).toEqual([[60, 20], [140, 6]]);
  // Near the street's end, or beside a crossing already there, none.
  expect(crossingsAt(ways, made, [[5, 5], [65, 5]])).toEqual(made);
});

test('a school crosses the street its gate faces, with a clear approach and room for a crossing', () => {
  const hall = [30, 10, 70, 10, 70, 20, 30, 20];
  const school: Building = { h: 9, min: 0, shape: [{ pts: hall, seam: new Uint8Array(4) }],
    school: { host: 'lot', entrance: [50, 10], gate: [50, 5], pinId: null, yard: hall, frontage: [0, 5, 100, 5], pitch: null } };
  const front: Way = { kind: 'road', cls: 'minor', pts: [0, -10, 100, -10], width: 6 };
  const back = { ...front, pts: [0, 8, 100, 8] };
  const at = (ways: Way[], blocked = false) => schoolApproach(school, ways, [], () => true, () => true, () => blocked);
  expect(at([back, front])).toMatchObject({ outcome: 'added', from: [50, 5], streetPoint: [50, -10] });
  expect(at([back])).toMatchObject({ outcome: 'no facing street' });
  for (const pts of [[0, 0, 100, 0], [50, 2, 50, -1]]) {
    expect(at([front, { kind: 'rail', cls: 'rail', width: 0, pts }]).outcome).toBe('unsuitable way');
  }
  expect(at([{ ...front, bridge: true }]).outcome).toBe('no facing street');
  expect(at([front, { kind: 'rail', cls: 'rail', width: 0, pts: [0, 0, 100, 0], bridge: true }]).outcome).toBe('added');
  const near = { ...front, pts: [44, -10, 100, -10] };
  expect(at([near])).toMatchObject({ access: 'clear', outcome: 'near junction' });
  expect(at([near], true)).toMatchObject({ access: 'blocked', outcome: 'near junction' });
  expect(at([{ ...front, cls: 'service' }])).toMatchObject({ access: 'clear', outcome: 'unsuitable way' });
  expect(schoolApproach(school, [front], [], () => false, () => true, () => false))
    .toMatchObject({ access: 'clear', outcome: 'not requested', streetPoint: [50, -10] });
  expect(at([front], true).outcome).toBe('blocked');
  school.school = { host: 'street', entrance: [50, 10], footway: [50, 10, 50, -10], street: front.pts, segmentOffset: 0, yard: null, pinId: null };
  expect(at([front]).outcome).toBe('added');
  expect(at([back, front]).outcome).toBe('different street');
  // A hall fitted along a short segment can reach the next segment of the same winding street.
  const bent = { ...front, pts: [0, -10, 40, -10, 100, -9] };
  school.school.street = [...bent.pts];
  expect(at([bent]).outcome).toBe('added');
});

test('the main junction nearest a fire station or hospital gets lights', () => {
  const g: Graph = { nodes: [0, 0, -100, 0, 100, 0, 0, 100, 300, 0, 300, 100, 400, 0], edges: [] };
  for (const [a, b, cls] of [[0, 1, 'secondary'], [0, 2, 'secondary'], [0, 3, 'minor'], [4, 2, 'minor'], [4, 5, 'minor'], [4, 6, 'minor']] as const)
    g.edges.push({ a, b, pts: [g.nodes[2 * a], g.nodes[2 * a + 1], g.nodes[2 * b], g.nodes[2 * b + 1]], cls, main: false });
  expect(signalsNear(g, [], [[250, 40]])).toEqual([]);
  expect(signalsNear(g, [], [[40, 40]])).toEqual([0, 0]);
});
