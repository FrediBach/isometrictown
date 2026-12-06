/**
 * Seed pins on a whole scene: the plot and building under the pin are made with the pin's seed,
 * and the rest of the town is left as it was.
 */
import { describe, expect, test } from 'vitest';
import { Camera } from '@/camera';
import { classify } from '@/classify';
import { drawnAs, imageScene } from '@/image';
import { centre } from '@/image-check';
import { fitImage, toImage } from '@/image-fit';
import { newPin } from '@/image-pins';
import { pointInRing } from '@/geo';
import { STYLES } from '@/styles';
import { DEFAULT_SETTINGS, type Settings } from '@/settings';
import type { Building, Town } from '@/tiles';
import { PICTURES } from '../support/pictures';

describe('seed pins', () => {
  const pic = PICTURES.gradient();
  const base: Settings = { ...structuredClone(DEFAULT_SETTINGS), source: 'image', image: pic.id, scale: 2500, tilt: 40, sheet: 'a4' };
  // A copy of the picture under another id each time, so the scene's cache can't answer.
  let n = 0;
  const lay = (set: Settings) => imageScene({ ...pic, id: `seed-${n++}` }, set);
  const plain = lay(base);
  const drawn = drawnAs(base);
  const cam = new Camera(drawn);
  const placed = fitImage(cam.rect, pic.w, pic.h, drawn.imageFit, drawn.imageFocus);
  const [mx, my] = cam.ground((cam.rect[0] + cam.rect[2]) / 2, (cam.rect[1] + cam.rect[3]) / 2);
  // A detached house near the middle of the drawing: a terrace keeps its street side's depth and building line.
  const house = plain.town.tagged.find((t) => t.building === 'house' && Math.hypot(t.x - mx, t.y - my) < 2000)!;
  const { x, y } = house;
  const [px, py] = toImage(placed, cam.sx(x, y), cam.sy(x, y, 0));
  const pinned = (seed: number, set = base) => lay({ ...set, imagePins: [newPin('seed', [], px / pic.w, py / pic.h, seed)] });
  const from = (b: Building) => Math.hypot(centre(b.shape[0].pts)[0] - x, centre(b.shape[0].pts)[1] - y);
  const plans = (t: Town, near: boolean) => t.buildings.filter((b) => (from(b) < 150) === near).map((b) => JSON.stringify([b.h, ...b.shape[0].pts]));

  test('the plot under the pin is laid out anew, and the town away from it stays put', () => {
    expect(house).toBeDefined();
    const scenes = [3, 4, 5].map((seed) => pinned(seed));
    for (const s of scenes) expect(s.pins).toEqual({ p1: true });
    expect(scenes.some((s) => plans(s.town, true).join() !== plans(plain.town, true).join())).toBe(true);
    for (const s of scenes) expect(plans(s.town, false)).toEqual(plans(plain.town, false));
  });

  test('the building on the pin takes its seed, and others keep the drawing’s', () => {
    const s = pinned(4321);
    const town = structuredClone(s.town);
    classify(town, STYLES[s.region.style], s.set, (a, b) => [Math.round(a), Math.round(b)]);
    expect(s.pins).toEqual({ p1: true });
    expect(town.buildings.find((b) => pointInRing(x, y, b.shape[0].pts))?.info?.own).toBe(4321);
    expect(town.buildings.find((b) => from(b) > 150)?.info?.own).toBe(base.seed);
  });
});
