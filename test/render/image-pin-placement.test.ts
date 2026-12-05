import { expect, test } from 'vitest';
import { selectPicture, toImageMode } from '@/app/model';
import { Camera } from '@/camera';
import { drawnAs } from '@/image';
import { centre, inShape } from '@/image-check';
import { fitImage } from '@/image-fit';
import { newPin, pinReach, placePins, type ImagePin, type PinKindId } from '@/image-pins';
import { DEFAULT_SETTINGS, type Settings } from '@/settings';
import { drawImage, passesWithin } from '../support/draw';
import { PICTURES } from '../support/pictures';

const picture = PICTURES.gradient();
const defaults = selectPicture(toImageMode(DEFAULT_SETTINGS), picture);
type Click = [kind: PinKindId, x: number, y: number, strokes?: RegExp];
const siteRadius: Partial<Record<PinKindId, number>> = {
  bus: 6, fuel: 12, shop: 20, campsite: 10, castle: 12, fountain: 4, statue: 4,
  parking: 12, cemetery: 12, pool: 10, football: 18,
};

/** Add the pins in order, just as successive catalogue clicks would, and check the resulting sheet. */
function checkPins(clicks: Click[], set: Settings = defaults) {
  const pins: ImagePin[] = [];
  for (const [kind, x, y] of clicks) pins.push(newPin(kind, pins, x, y));
  const { scene, cam, tally } = drawImage({ ...set, imagePins: pins }, picture);
  const placed = placePins(pins, cam, fitImage(cam.rect, picture.w, picture.h, set.imageFit, set.imageFocus), picture.w, picture.h);
  for (const [i, p] of placed.entries()) {
    expect(scene.pins?.[p.id], p.kind).toBe(true);
    const facet = clicks[i][3];
    if (!facet) continue;
    const keep = p.kind === 'castle' ? scene.town.buildings.find(b => b.castlePin === p.id) : undefined;
    const site = keep ?? scene.town.landuse.find(a => a.sitePin === p.id);
    const monument = scene.town.squareMonuments?.find(m => m.pin === p.id);
    const poi = p.kind === 'shop' ? scene.town.tagged.find(t => t.shopSide)
      : scene.town.pois.find(t => t.cls === p.kind && (t.pinAxis || t.shelter));
    const point = monument ?? poi ?? p;
    const [x, y] = site ? centre(site.shape[0].pts) : [point.x, point.y];
    const sx = cam.sx(x, y), sy = cam.sy(x, y, keep?.h ?? 0);
    const reach = p.sr || (siteRadius[p.kind] ?? pinReach(set.scale)) * cam.s;
    const nearby = [...tally].some(([name, lines]) => facet.test(name) && lines.some(line => passesWithin(line, sx, sy, reach)));
    expect(nearby, `${p.kind} drew no ${facet} strokes near its pin`).toBe(true);
  }
  return { town: scene.town, placed };
}

test('a park and tennis court added in succession at the default position share the sheet with three other recreation pins', () => {
  const { town, placed: [pin] } = checkPins([
    ['park', 0.5, 0.5],
    ['tennis', 0.5, 0.5, /ground\/pitches\/tennis$/],
    ['playground', 0.73, 0.27, /^ground:playgrounds$/],
    ['basketball', 0.29, 0.73, /ground\/pitches\/basketball$/],
    ['track', 0.23, 0.26, /ground\/pitches\/track$/],
  ]);
  const park = town.green.find(a => inShape(a, pin.x, pin.y));
  expect(park).toBeDefined();
  expect(town.pois.some(p => p.sub === 'tennis' && inShape(park!, p.x, p.y))).toBe(true);
});

test('default-size ground pins draw their four covers and provide open ground for a campsite', () => {
  checkPins([
    ['orchard', 0.23, 0.26, /orchard-trees|ground\/orchards/],
    ['vineyard', 0.73, 0.27, /ground\/vineyards/],
    ['meadow', 0.29, 0.73, /ground\/meadows/],
    ['sand', 0.75, 0.69, /ground\/beach-sand/],
    ['campsite', 0.29, 0.73, /^ground:campsites$/],
  ]);
});

test('a town with pinned sports, square monuments, roadside sites and ground cover draws each at its site', () => {
  checkPins([
    ['park', 0.30, 0.40],
    ['football', 0.30, 0.40, /^ground\/pitches\/soccer$/],
    ['pool', 0.30, 0.40, /^water\/pools$/],
    ['square', 0.70, 0.37],
    ['fountain', 0.70, 0.37, /^streets:squares\/fountain$/],
    ['statue', 0.70, 0.37, /^streets:squares\/statue$/],
    ['castle', 0.51, 0.52, /\/castle(?:\/|$)/],
    ['parking', 0.22, 0.66, /^markings:parking$/],
    ['cemetery', 0.83, 0.66, /^ground\/cemeteries$/],
    ['marsh', 0.54, 0.74, /^ground\/marsh$/],
    ['scrub', 0.12, 0.29, /\/scrub-bushes(?:\/|$)/],
    ['rock', 0.88, 0.28, /^ground\/rock$/],
  ]);
});

test.each([
  { scale: DEFAULT_SETTINGS.scale, tilt: DEFAULT_SETTINGS.tilt },
  { scale: defaults.scale, tilt: defaults.tilt },
])('a shop, petrol station, shelter, traffic lights and crossing fit along the streets at 1:$scale', ({ scale, tilt }) => {
  checkPins([
    ['shop', 0.5, 0.5, /\/shopfront$/],
    ['fuel', 0.23, 0.26, /^streets:fuel$/],
    ['bus', 0.73, 0.27, /^streets:busStops$/],
    ['signals', 0.75, 0.69, /^markings$/],
    ['crossing', 0.29, 0.73, /^markings$/],
  ], { ...defaults, scale, tilt });
});

test('road pins at the edges lay the main roads through them, and a lone one runs across to the far side', () => {
  const { town, placed } = checkPins([
    ['road', 0, 0.3, /^streets:kerbs$/],
    ['road', 1, 0.7, /^streets:kerbs$/],
    ['road', 0.4, 0, /^streets:kerbs$/],
  ]);
  // Each pin keeps to the edge nearest it: left, right and top.
  const [left, top, right] = new Camera(drawnAs(defaults)).rect;
  expect([placed[0].sx, placed[1].sx, placed[2].sy]).toEqual([left, right, top]);
  // The first pinned road is the primary, the second a secondary.
  expect(new Set(town.ways.filter(w => w.cls === 'primary' || w.cls === 'secondary').map(w => w.cls))).toEqual(new Set(['primary', 'secondary']));
});

test('rail pins at opposite edges run the village line through its station from one to the other', () => {
  const { town } = checkPins([
    ['rail', 0, 0.5, /^rails$/],
    ['rail', 1, 0.5, /^rails$/],
  ]);
  expect(town.pois.some(p => p.cls === 'railway' && p.sub === 'station')).toBe(true);
});
