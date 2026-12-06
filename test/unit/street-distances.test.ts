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
