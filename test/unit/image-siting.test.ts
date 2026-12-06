import { schoolHomeCells } from '../../lab/school-homes';
import { expect, test } from 'vitest';
import { amenityFactor, choose, Coverage, homesOf, rankOf, realisedSchoolCatchments, settlementAt, settlementNear, Supply, type Catchment } from '@/image-siting';
import { LABELS, type Label } from '@/image-tone';
import type { SchoolGround } from '@/tiles';
import type { Zones } from '@/image-zones';

/** A land plan of `W` × `H` cells of 4 m, meadow except where `paint` names a label. */
function plan(W: number, H: number, paint: (i: number, j: number) => Label | null, level = 0.5): Zones {
  const label = new Uint8Array(W * H).fill(LABELS.indexOf('meadow'));
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const l = paint(i, j);
    if (l) label[j * W + i] = LABELS.indexOf(l);
  }
  return { x0: 0, y0: 0, cell: 4, W, H, label, level: new Float32Array(W * H).fill(level), warmth: new Float32Array(W * H), sp: new Int32Array(W * H) };
}

test('the Amenities factor is as set up to 100%, then grows to eight times at 200%', () => {
  expect(amenityFactor(0)).toBe(0);
  expect(amenityFactor(0.5)).toBe(0.5);
  expect(amenityFactor(1)).toBe(1);
  expect(amenityFactor(1.5)).toBeCloseTo(Math.sqrt(8));
  expect(amenityFactor(2)).toBe(8);
});

test('homes follow the built label and its level, and works give jobs instead', () => {
  // 100 m squares of suburb at its lowest and highest level, and of works.
  const sparse = homesOf(plan(25, 25, () => 'suburb', 0));
  const dense = homesOf(plan(25, 25, () => 'suburb', 1));
  const total = (a: Float32Array) => a.reduce((s, v) => s + v, 0);
  expect(total(sparse.homes)).toBeCloseTo(10);
  expect(total(dense.homes)).toBeCloseTo(30);
  const works = homesOf(plan(25, 25, () => 'works', 0));
  expect(total(works.homes)).toBe(0);
  expect(total(works.jobs)).toBeCloseTo(20);
});

test('built land splits into settlements across wide gaps, not narrow ones', () => {
  // Two 200 m blocks of rows 80 m apart, and a third 300 m further on.
  const W = 300, H = 60;
  const z = plan(W, H, (i, j) => j > 5 && j < 55 && ((i > 10 && i < 60) || (i > 80 && i < 130) || (i > 205 && i < 255)) ? 'rows' : null);
  const h = homesOf(z);
  expect(h.settlements).toHaveLength(2);
  const [a, b] = [settlementAt(h, 100, 120)!, settlementAt(h, 900, 120)!];
  // The first two blocks are one settlement, across the narrow gap; the third is another.
  expect(settlementAt(h, 400, 120)).toBe(a);
  expect(settlementAt(h, 280, 120)).toBe(a);
  expect(b.id).not.toBe(a.id);
  expect(settlementAt(h, 700, 120)).toBeUndefined();
  expect(settlementNear(h, 750, 120, 150)).toBe(b);
  expect(a.homes).toBeGreaterThan(b.homes);
  // The middle of a settlement lies deeper inside it than its rim.
  expect(h.edge[Math.floor(120 / 25) * h.W + Math.floor(230 / 25)]).toBeGreaterThan(h.edge[Math.floor(30 / 25) * h.W + Math.floor(230 / 25)]);
});

test('a settlement that runs off the plan takes the rank its fabric implies', () => {
  expect(rankOf(30, false, { suburb: 3 })).toBe(0);
  expect(rankOf(800, false, { rows: 12 })).toBe(2);
  expect(rankOf(30, true, { blocks: 2.5 })).toBe(3);
  expect(rankOf(30, true, { old: 2 })).toBe(2);
  expect(rankOf(30, true, { suburb: 1 })).toBe(1);
  const z = plan(100, 100, (i) => (i < 50 ? 'blocks' : null));
  const h = homesOf(z);
  expect(h.settlements[0].open).toBe(true);
  expect(h.settlements[0].rank).toBeGreaterThanOrEqual(3);
});

test('a core of the town lying in a settlement becomes its core', () => {
  const z = plan(100, 100, (i, j) => (i > 10 && i < 90 && j > 10 && j < 90 ? 'old' : null));
  expect(homesOf(z, [[150, 250]]).settlements[0].core).toEqual([150, 250]);
  expect(homesOf(z, [[5, 5]]).settlements[0].core).not.toEqual([5, 5]);
});

test('coverage counts each home once, however many sites reach it', () => {
  const h = homesOf(plan(100, 100, () => 'suburb'));
  const cover = new Coverage(h);
  const all = cover.gain(200, 200, 1000);
  expect(all).toBeCloseTo(h.homes.reduce((a, v) => a + v, 0));
  const near = cover.gain(200, 200, 100);
  // The catchment is the square of the circle's area.
  expect(near).toBeCloseTo((all * Math.PI * 100 * 100) / (400 * 400), -1);
  expect(cover.gain(200, 200, 100, 5)).toBe(5);
  cover.serve(200, 200, 150);
  expect(cover.gain(200, 200, 100)).toBe(0);
  expect(cover.served(h.settlements[0])).toBeGreaterThan(0.4);
});

test('a site serves the nearest homes first, up to as many as one serves', () => {
  const h = homesOf(plan(100, 100, () => 'suburb'));
  const record: Catchment[] = [];
  const cover = new Coverage(h, false, record);
  const all = cover.gain(200, 200, 1000);
  cover.serve(200, 200, 1000, 40);
  expect(cover.gain(200, 200, 1000)).toBeCloseTo(all - 40);
  expect(record).toMatchObject([{ site: [200, 200], radius: 1000, capacity: 40, homes: 40 }]);
  expect(record[0].furthestHomeCell).not.toBeNull();
  // What it served lies round it, not spread over its whole reach.
  expect(cover.gain(200, 200, 25)).toBe(0);
  expect(cover.gain(50, 50, 25)).toBeGreaterThan(0);
});

test('school frontage evidence keeps fractional demand and unresolved cells in reservation order', () => {
  const h = homesOf(plan(12, 6, () => 'suburb'));
  h.homes.fill(0);
  h.homes[0] = 5;
  h.homes[1] = 3;
  h.view.fill(1);
  const planned: Catchment[] = [];
  const cover = new Coverage(h, true, planned);
  cover.serve(12, 12, 100, 2.5);
  cover.serve(14, 12, 100);
  const credits = schoolHomeCells(h, planned, [
    { x: 3, y: 3, building: 'house', homeFront: [3, 0] },
    { x: 12, y: 12, building: 'terrace', homeFront: [12, 0], homeStreetPoint: [12, -4] },
    { x: 36, y: 12, building: 'retail', homeFront: [36, 0] },
  ]);
  expect(credits.get('12,12')).toMatchObject({ withFrontage: 2.5, withoutFrontage: 0 });
  expect(credits.get('14,12')).toEqual({
    withFrontage: 2.5, withoutFrontage: 3, cells: [
      { centre: [12.5, 12.5], homes: 2.5, residence: { position: [12, 12], frontage: [12, 0], streetPoint: [12, -4] } },
      { centre: [37.5, 12.5], homes: 3, residence: null },
    ],
  });
});

test('an unbuilt school releases its homes to the next school in reach', () => {
  const h = homesOf(plan(100, 100, () => 'suburb'));
  const planned: Catchment[] = [];
  const provisional = new Coverage(h, true, planned);
  provisional.serve(190, 200, 1000, 1000);
  provisional.serve(200, 200, 1000, 1000);
  expect(planned[0].homes).toBeGreaterThan(0);
  expect(planned[1].homes).toBe(0);
  const yard = [180, 180, 220, 180, 220, 220, 180, 220];
  const school: SchoolGround = { host: 'lot', yard, pinId: null, entrance: [200, 180], gate: [200, 180], frontage: yard.slice(0, 4), pitch: null };
  const actual = realisedSchoolCatchments(h, planned, [{ school, shape: [{ pts: yard, seam: new Uint8Array(4) }], h: 9, min: 0 }]);
  expect(actual[0]).toMatchObject({ homes: 0, furthestHomeCell: null });
  expect(actual[1].homes).toBeCloseTo(planned[0].homes);
  expect(planned[1].homes).toBe(0);
});

test('choosing takes the best first, rechecks values as they fall, and lets ties go to the earlier candidate', () => {
  const h = homesOf(plan(150, 50, () => 'suburb'));
  const cover = new Coverage(h);
  // Candidates along a line; each serves the homes within 150 m.
  const cands = Array.from({ length: 25 }, (_, i) => ({ x: 12 + i * 24, y: 100 }));
  const taken: number[] = [];
  choose(cands, (c) => cover.gain(c.x, c.y, 170), (c) => {
    taken.push(c.x);
    cover.serve(c.x, c.y, 150);
    return true;
  }, 1);
  // The first site taken serves the most homes, so it stands in the middle stretch, clear of the ends.
  expect(taken[0]).toBeGreaterThanOrEqual(150);
  expect(taken[0]).toBeLessThanOrEqual(450);
  expect(taken.length).toBeLessThanOrEqual(8);
  expect(cover.served(h.settlements[0])).toBeGreaterThan(0.99);
  // Equal values: the first candidate wins, and a refusal passes to the next.
  const order: number[] = [];
  choose([0, 1, 2], () => 1, (c) => (order.push(c), c !== 0), 0, 1);
  expect(order).toEqual([0, 1]);
});

test('supply keeps sites of a kind apart, pins included', () => {
  const s = new Supply();
  s.add({ kind: 'school', x: 0, y: 0, pin: 'p1' });
  expect(s.near('school', 300, 0, 700)).toBe(true);
  expect(s.near('school', 800, 0, 700)).toBe(false);
  expect(s.near('worship', 0, 0, 700)).toBe(false);
  expect(s.of('school')[0].pin).toBe('p1');
});
