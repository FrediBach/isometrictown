import { expect, test } from 'vitest';
import { selectPicture, toImageMode } from '@/app/model';
import { centre, inShape } from '@/image-check';
import { fitImage } from '@/image-fit';
import { newPin, pinReach, placePins, type ImagePin, type PinKindId } from '@/image-pins';
import { DEFAULT_SETTINGS, type Settings } from '@/settings';
import { drawImage, passesWithin } from '../support/draw';
import { PICTURES } from '../support/pictures';

const picture = PICTURES.gradient();
const defaults = selectPicture(toImageMode(DEFAULT_SETTINGS), picture);
type Click = [kind: PinKindId, x: number, y: number, strokes?: RegExp];
const siteRadius: Partial<Record<PinKindId, number>> = { bus: 6, fuel: 12, shop: 20, campsite: 10 };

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
    const site = scene.town.landuse.find(a => a.recreationPin === p.id);
    const poi = p.kind === 'shop' ? scene.town.tagged.find(t => t.shopSide)
      : scene.town.pois.find(t => t.cls === p.kind && (t.pinAxis || t.shelter));
    const [x, y] = site ? centre(site.shape[0].pts) : [poi?.x ?? p.x, poi?.y ?? p.y];
    const sx = cam.sx(x, y), sy = cam.sy(x, y, 0);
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
