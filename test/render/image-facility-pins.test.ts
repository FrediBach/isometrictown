import { expect, test } from 'vitest';
import { selectPicture, toImageMode } from '@/app/model';
import { imageScene } from '@/image';
import { centre, overlapsSite } from '@/image-check';
import { newPin } from '@/image-pins';
import { DEFAULT_SETTINGS } from '@/settings';
import { drawImage, passesWithin } from '../support/draw';
import { PICTURES } from '../support/pictures';

test('a car park and cemetery placed together keep separate plots, a connected driveway, bays and gravestones', () => {
  const pic = PICTURES.gradient(), base = selectPicture(toImageMode(DEFAULT_SETTINGS), pic);
  const parking = newPin('parking', []), cemetery = newPin('cemetery', [parking]);
  const { cam, scene, tally } = drawImage({ ...base, imagePins: [parking, cemetery] }, pic);
  const town = scene.town;
  expect(scene.pins).toEqual({ [parking.id]: true, [cemetery.id]: true });
  const yard = town.landuse.find(a => a.sitePin === parking.id)!;
  const burial = town.landuse.find(a => a.sitePin === cemetery.id)!;
  expect(yard.cls).toBe('parking');
  expect(burial.cls).toBe('cemetery');
  expect(overlapsSite(yard.shape, burial.shape[0].pts)).toBe(false);
  const aisle = town.ways.find(w => w.parkingPin === parking.id)!;
  expect(aisle.service).toBe('parking_aisle');
  expect(town.ways.some(w => w.service === 'driveway' && w.pts.at(-2) === aisle.pts[0] && w.pts.at(-1) === aisle.pts[1])).toBe(true);
  for (const [area, layer] of [[yard, 'markings:parking'], [burial, 'ground/cemeteries']] as const) {
    const ring = area.shape[0].pts, [x, y] = centre(ring);
    expect(town.buildings.some(b => overlapsSite(b.shape, ring))).toBe(false);
    expect(tally.get(layer)?.filter(line => passesWithin(line, cam.sx(x, y), cam.sy(x, y, 0), 10 * cam.s)).length).toBeGreaterThanOrEqual(3);
  }
  const removed = imageScene(pic, { ...base, imagePins: [parking] });
  expect(removed.town.landuse.find(a => a.sitePin === parking.id)).toEqual(yard);
  expect(removed.town.landuse.some(a => a.sitePin === cemetery.id)).toBe(false);
});

test('a pinned pond without a dry site cannot yield a car park or a cemetery', () => {
  const pic = PICTURES.gradient(), base = selectPicture(toImageMode(DEFAULT_SETTINGS), pic);
  const pond = { ...newPin('water', []), r: 0.24 }, parking = newPin('parking', [pond]), cemetery = newPin('cemetery', [pond, parking]);
  const s = imageScene(pic, { ...base, imagePins: [pond, parking, cemetery] });
  expect(s.pins).toEqual({ [pond.id]: true, [parking.id]: false, [cemetery.id]: false });
  expect(s.town.landuse.some(a => a.sitePin === parking.id || a.sitePin === cemetery.id)).toBe(false);
  expect(s.town.ways.some(w => w.parkingPin === parking.id)).toBe(false);
});
