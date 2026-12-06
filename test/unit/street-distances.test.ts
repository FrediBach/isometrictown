import { schoolPavements } from '../../lab/school-pavements';
import { lotAccess } from '../../lab/lot-access';
import { empty, type Way } from '@/tiles';
import { expect, test } from 'vitest';
import { StreetDistances } from '../../lab/street-distances';
import { schoolStreetLegs } from '../../lab/school-homes';
import type { GraphEdge } from '@/image-streets';

const edge = (a: number, b: number, pts: number[]): GraphEdge => ({ a, b, pts, cls: 'minor', main: false });
const horizontal = edge(0, 1, [0, 0, 50, 0, 50, 50]);
const vertical = edge(2, 3, [25, -25, 25, 25]);
const graph = { nodes: [0, 0, 50, 50, 25, -25, 25, 25], edges: [horizontal, vertical] };

test('street legs use partial segments, follow bends and only transfer at shared junctions', () => {
  const network = new StreetDistances(graph);
  const route = network.towards([50, 30])!;
  const leg = route([10, 0]);
  expect(leg.metres).toBe(70);
  expect(leg.trace?.()).toEqual([10, 0, 50, 0, 50, 30]);
  expect(route([50, 12]).metres).toBe(18);
  expect(route([25, -5]).reason).toBe('disconnected streets');
  expect(route([25, 0]).reason).toBe('unmatched home street point');
  expect(network.towards([50.1, 30])).toBeNull();
  const joined = new StreetDistances({ ...graph, edges: [...graph.edges, edge(1, 3, [50, 50, 25, 25])] });
  expect(joined.towards([50, 30])!([25, -5]).trace?.()).toEqual([25, -5, 25, 25, 50, 50, 50, 30]);
});

test('school street diagnostics retain unresolved credits and count detours beyond the radial reach', () => {
  const network = new StreetDistances(graph);
  const cells = [10, 45].map((x, i) => ({ centre: [x, 5] as [number, number], homes: i + 0.5,
    residence: { position: [x, 6] as [number, number], frontage: [x, 4] as [number, number], streetPoint: [x, 0] as [number, number] } }));
  const result = schoolStreetLegs(network, { access: 'clear', outcome: 'near junction', school: [50, 32], from: [50, 31], streetPoint: [50, 30] },
    [...cells, { centre: [100, 100], residence: null, homes: 2 }], 60);
  expect(result.streets).toMatchObject({ measuredHomes: 2, beyondRadiusHomes: 0.5, unresolvedHomes: 2,
    longest: { cell: [10, 5], metres: 70, points: [10, 0, 50, 0, 50, 30] } });
  expect(result.cells[2].reason).toBe('no matched residence');
  expect(schoolStreetLegs(network, null, cells, null).streets.unresolvedHomes).toBe(2);
});

test('block-lot access follows the outward normal across the verge and stops at intervening barriers', () => {
  const town = empty();
  const front: Way = { kind: 'road', cls: 'minor', width: 6, pts: [-20, -5, 20, -5] };
  town.ways.push({ ...front, pts: [-20, 1, 20, 1] }, front);
  const at = () => lotAccess(town)([0, 0], [0, -1]);
  expect(at().point).toEqual([0, -5]);
  town.ways.push({ kind: 'rail', cls: 'rail', width: 2, pts: [-20, -2, 20, -2] });
  expect(at().reason).toBe('railway across frontage');
  town.ways[town.ways.length - 1].bridge = true;
  expect(at().point).toEqual([0, -5]);
  town.streams.push({ pts: [-10, -2, 10, -2], width: 1 });
  expect(at().reason).toBe('water across frontage');
  town.streams = [];
  const obstacle = [{ pts: [-1, -2, 1, -2, 1, -1, -1, -1], seam: new Uint8Array(4) }];
  town.water.push(obstacle);
  expect(at().reason).toBe('water across frontage');
  town.water = [];
  town.buildings.push({ shape: obstacle, h: 4, min: 0 });
  expect(at().reason).toBe('building across frontage');
  town.buildings = [];
  front.pts = [0, -2, 0, -20];
  expect(at().reason).toBe('street runs along approach');
  front.pts = [-20, -20, 20, -20];
  expect(at().point).toBeNull();
});

test('direct pavement walks stay on one side and stop at intervening roads, rail, buildings and water', () => {
  const town = empty();
  town.ways.push({ kind: 'road', cls: 'minor', width: 6, pts: [0, 0, 100, 0] });
  const walk = () => schoolPavements(town)({ access: 'clear', outcome: 'near junction', school: [80, 14], from: [80, 10], streetPoint: [80, 0] });
  const home = () => walk()?.([20, 5], [20, 0]);
  expect(home()).toEqual({ metres: 66.5, points: [20, 5, 20, 4.25, 80, 4.25, 80, 10] });
  expect(walk()?.([20, -5], [20, 0])).toBeNull();
  expect(walk()?.([20, 5], [20, 1])).toBeNull();
  town.ways.push({ kind: 'road', cls: 'minor', width: 4, pts: [50, 6, 50, 30] });
  expect(home()).toBeNull();
  town.ways.pop();
  town.ways.push({ kind: 'rail', cls: 'rail', width: 2, pts: [50, -20, 50, 30] });
  expect(home()).toBeNull();
  town.ways[1].bridge = true;
  expect(home()?.metres).toBe(66.5);
  town.streams.push({ pts: [50, -10, 50, 20], width: 1 });
  expect(home()).toBeNull();
  town.streams = [];
  town.buildings.push({ h: 3, min: 0, shape: [{ pts: [40, 4, 42, 4, 42, 6, 40, 6], seam: new Uint8Array(4) }] });
  expect(home()).toBeNull();
});

test('a pavement can follow a bend on one street in either direction', () => {
  const town = empty();
  town.ways.push({ kind: 'road', cls: 'minor', width: 6, pts: [0, 0, 40, 0, 80, 30] });
  const pavement = schoolPavements(town);
  const forwards = pavement({ access: 'clear', outcome: 'added', school: [64, 32], from: [57, 19], streetPoint: [60, 15] });
  const back = pavement({ access: 'clear', outcome: 'added', school: [10, 8], from: [10, 5], streetPoint: [10, 0] });
  const walk = forwards?.([10, 5], [10, 0]);
  expect(walk?.points).toHaveLength(10);
  expect(walk?.metres).toBeCloseTo(back?.([57, 19], [60, 15])?.metres ?? 0);
  expect(forwards?.([10, -5], [10, 0])).toBeNull();
});

test('opposite pavement walks choose the shortest clear marked crossing on the fitted street', () => {
  const town = empty();
  town.ways.push({ kind: 'road', cls: 'minor', width: 6, pts: [0, 0, 59, 0, 61, 0, 160, 0] });
  const walk = () => schoolPavements(town)({ access: 'clear', outcome: 'near crossing', school: [80, 14], from: [80, 10], streetPoint: [80, 0] })?.([20, -5], [20, 0]);
  const near = { x: 60, y: 0, kind: 'signals' as const };
  const far = { x: 110, y: 0, kind: 'zebra' as const };
  town.controls = { signals: [], crossings: [far, near] };
  expect(walk()).toMatchObject({ metres: 75, crossing: near });
  // A separate railway across the marked crossing forces the longer walk.
  town.ways.push({ kind: 'rail', cls: 'rail', width: 1, pts: [59, 1, 61, 1] });
  expect(walk()).toMatchObject({ metres: 135, crossing: far });
  town.controls.crossings = [near, { ...far, y: 1 }];
  expect(walk()).toBeNull();
  town.ways[1].bridge = true;
  expect(walk()?.crossing).toEqual(near);
});

test('a pavement turns on a shared clear corner between streets of different widths', () => {
  const town = empty();
  const home: Way = { kind: 'road', cls: 'minor', width: 6, pts: [0, 80, 0, 0] };
  const school: Way = { kind: 'road', cls: 'minor', width: 10, pts: [0, 0, 100, 0] };
  town.ways.push(home, school);
  const routes = () => schoolPavements(town)({ access: 'clear', outcome: 'near junction', school: [50, 12], from: [50, 10], streetPoint: [50, 0] });
  const walk = () => routes()?.([7, 40], [0, 40]);
  expect(walk()).toMatchObject({ junction: [0, 0], points: [7, 40, 4.25, 40, 4.25, 6.25, 50, 6.25, 50, 10] });
  expect(routes()?.([-7, 40], [0, 40])).toBeNull();
  home.pts = [0, 0, 0, 2, 0, 4, 0, 80];
  expect(walk()?.junction).toEqual([0, 0]);
  town.ways.push({ kind: 'road', cls: 'minor', width: 4, pts: [0, 0, 40, 40] });
  expect(walk()).toBeNull();
  town.ways.pop();
  home.pts = [0, -10, 0, 80];
  expect(walk()).toBeNull();
});

test('a school walk can cross before or after turning, with at most one marked crossing', () => {
  const town = empty();
  town.ways.push({ kind: 'road', cls: 'minor', width: 6, pts: [0, 80, 0, 31, 0, 29, 0, 0] },
    { kind: 'road', cls: 'minor', width: 10, pts: [0, 0, 100, 0] });
  const homeCross = { x: 0, y: 30, kind: 'zebra' as const };
  const schoolCross = { x: 60, y: 0, kind: 'signals' as const };
  town.controls = { signals: [], crossings: [homeCross, schoolCross] };
  const walk = (homeX: number, gateY: number) => schoolPavements(town)({ access: 'clear', outcome: 'near junction',
    school: [50, gateY], from: [50, gateY], streetPoint: [50, 0] })?.([homeX, 40], [0, 40]);
  expect(walk(-7, 10)).toMatchObject({ junction: [0, 0], crossing: homeCross });
  expect(walk(7, -10)).toMatchObject({ junction: [0, 0], crossing: schoolCross });
  expect(walk(-7, -10)).toBeNull();
  town.ways.push({ kind: 'rail', cls: 'rail', width: 1, pts: [-1, 29, -1, 31] });
  expect(walk(-7, 10)).toBeNull();
  expect(walk(7, -10)?.crossing).toEqual(schoolCross);
});
