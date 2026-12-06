import { expect, test } from 'vitest';
import { selectPicture, toImageMode } from '@/app/model';
import { imageScene } from '@/image';
import { centre, inShape, overlapsSite } from '@/image-check';
import { MONUMENT_SIZE, newPin } from '@/image-pins';
import { render } from '@/render';
import { empty } from '@/tiles';
import { DEFAULT_SETTINGS } from '@/settings';
import { drawImage, passesWithin } from '../support/draw';
import { fixturePicture, PICTURES } from '../support/pictures';

const picture = PICTURES.gradient();
const defaults = selectPicture(toImageMode(DEFAULT_SETTINGS), picture);

test('a keep and two pocket squares draw the selected catalogue feature at their own sites', () => {
  const castle = newPin('castle', [], 0.5, 0.5);
  const fountain = newPin('fountain', [castle], 0.23, 0.26);
  const statue = newPin('statue', [castle, fountain], 0.29, 0.73);
  const { scene, tally, cam } = drawImage({ ...defaults, imagePins: [castle, fountain, statue] }, picture);
  expect(scene.pins).toEqual({ [castle.id]: true, [fountain.id]: true, [statue.id]: true });
  const { town } = scene;
  const keep = town.buildings.find(b => b.castlePin === castle.id)!;
  expect(keep.info?.castle).toBe(true);
  expect(town.buildings.some(b => b !== keep && overlapsSite(keep.shape, b.shape[0].pts))).toBe(false);
  expect(town.pools.some(pool => overlapsSite(pool, keep.shape[0].pts))).toBe(false);
  const [kx, ky] = centre(keep.shape[0].pts);
  const battlements = [...tally].filter(([key]) => key.includes('/castle') && key.includes('/battlements'));
  expect(battlements.flatMap(([, lines]) => lines).some(l => passesWithin(l, cam.sx(kx, ky), cam.sy(kx, ky, keep.h), 6))).toBe(true);
  for (const pin of [fountain, statue]) {
    const monument = town.squareMonuments?.find(m => m.pin === pin.id)!;
    expect(monument.kind).toBe(pin.kind);
    const square = town.plazas[monument.plaza];
    expect(inShape(square, monument.x, monument.y)).toBe(true);
    expect(town.buildings.some(b => overlapsSite(square, b.shape[0].pts))).toBe(false);
    const lines = tally.get('streets:squares/' + pin.kind) ?? [];
    expect(lines.some(l => passesWithin(l, cam.sx(monument.x, monument.y), cam.sy(monument.x, monument.y, 0), 2))).toBe(true);
  }
});

test('a fountain behind a high roof moves far enough across its square to show the basin and jets', () => {
  const fountain = newPin('fountain', [], 0.75, 0.69);
  const { scene, cam, tally } = drawImage({ ...defaults, imagePins: [fountain] }, picture);
  const m = scene.town.squareMonuments!.find(m => m.pin === fountain.id)!;
  const lines = tally.get('streets:squares/fountain') ?? [];
  expect(lines.filter(l => passesWithin(l, cam.sx(m.x, m.y), cam.sy(m.x, m.y, 0), 3)).length).toBeGreaterThanOrEqual(4);
});

test('a castle can face onto a park when the streets near the click have no suitable plot', () => {
  const picture = fixturePicture('logo');
  const castle = newPin('castle', [], 0.73, 0.27);
  const set = { ...selectPicture(toImageMode(DEFAULT_SETTINGS), picture), imagePins: [castle] };
  const { town, pins } = imageScene(picture, set);
  expect(pins?.[castle.id]).toBe(true);
  const keep = town.buildings.find(b => b.castlePin === castle.id)!;
  expect(town.green.some(park => overlapsSite(park, keep.shape[0].pts))).toBe(false);
});

test('two monuments added to one selected square stand separately inside it', () => {
  const picture = fixturePicture('logo');
  const defaults = selectPicture(toImageMode(DEFAULT_SETTINGS), picture);
  const square = newPin('square', [], 0.73, 0.27);
  const fountain = newPin('fountain', [square], square.x, square.y);
  const statue = newPin('statue', [square, fountain], square.x, square.y);
  const { town, pins } = imageScene(picture, { ...defaults, imagePins: [square, fountain, statue] });
  expect(pins).toEqual({ [square.id]: true, [fountain.id]: true, [statue.id]: true });
  const [f, s] = town.squareMonuments!.filter(m => m.pin);
  expect(f.plaza).toBe(s.plaza);
  expect(Math.hypot(f.x - s.x, f.y - s.y)).toBeGreaterThanOrEqual(9);
});

test('a pin surrounded by water cannot take credit for an unrelated monument', () => {
  const lake = { ...newPin('water', [], 0.5, 0.5), r: 0.3, feather: 0 };
  const castle = newPin('castle', [lake], 0.5, 0.5);
  const fountain = newPin('fountain', [lake, castle], 0.5, 0.5);
  const statue = newPin('statue', [lake, castle, fountain], 0.5, 0.5);
  const { town, pins } = imageScene(picture, { ...defaults, imagePins: [lake, castle, fountain, statue] });
  expect(pins).toEqual({ [lake.id]: true, [castle.id]: false, [fountain.id]: false, [statue.id]: false });
  expect((town.squareMonuments ?? []).filter(m => m.pin)).toEqual([]);
});

test('freestanding pins draw compact square, round, hexagonal and unpaved sites across seeds', () => {
  for (const kind of ['fountain', 'statue'] as const) {
    const pin = newPin(kind, [], 0.29, 0.73);
    for (const [seed, surround] of [[1, 'square'], [2, 'hexagon'], [7, 'round'], [10, 'none']] as const) {
      const scene = imageScene(picture, { ...defaults, scale: 1000, seed, imageAmenities: 0, imagePins: [pin] });
      const m = scene.town.squareMonuments!.find(m => m.pin === pin.id)!;
      expect(m.surround).toBe(surround);
      const shape = scene.town.plazas[m.plaza], pts = shape[0].pts;
      expect(pts.length / 2).toBe(surround === 'square' ? 4 : surround === 'hexagon' ? 6 : 32);
      const width = surround === 'none' ? MONUMENT_SIZE[kind].footprint : MONUMENT_SIZE[kind].court;
      const maxRadius = Math.max(...pts.filter((_, i) => i % 2 === 0).map((x, i) => Math.hypot(x - m.x, pts[i * 2 + 1] - m.y)));
      expect(maxRadius).toBeCloseTo(surround === 'square' ? width / Math.SQRT2 : width / 2);
      // Isolate the reserved site to distinguish its paving from other squares in the town.
      const tally = new Map<string, number[][]>();
      render({ ...empty(), plazas: [shape], squareMonuments: [{ ...m, plaza: 0 }] },
        scene.set, scene.frame, scene.style, undefined, scene.region.left, tally);
      expect((tally.get('streets:plazas') ?? []).length > 0).toBe(surround !== 'none');
      expect((tally.get('streets:squares/' + kind) ?? []).length).toBeGreaterThan(3);
    }
  }
});
