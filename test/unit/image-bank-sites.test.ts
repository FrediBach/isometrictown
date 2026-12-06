import { expect, test } from 'vitest';
import { bankSite } from '@/image-bank-sites';
import { centre, containsSite, Ground } from '@/image-check';
import { empty } from '@/tiles';

test('a stream can power a mill on either bank, with the wheel pointing inwards', () => {
  const town = empty();
  town.streams.push({ pts: [-40, 0, 40, 0], width: 4 });
  const ground = new Ground(town);
  for (const side of [-1, 1]) {
    const q = bankSite(town, 'watermill', { x: 0, y: side * 6 }, 4, [9, 6], ground, () => true)!;
    const [, y] = centre(q);
    expect(side * y).toBeCloseTo(5.2);
    expect(Math.abs(y + 3.85 * (q[2] - q[0]) / 18)).toBeLessThan(2);
  }
});

test('a wreck can lie entirely on dry sand while a mill needs water and a wreck needs a clear site', () => {
  const town = empty(), pin = { x: 0, y: 0 };
  const beach = [{ pts: [-40, -40, 40, -40, 40, 40, -40, 40], seam: new Uint8Array(4) }];
  const ground = new Ground(town);
  const fit = (kind: 'shipwreck' | 'watermill', clear = true) => bankSite(town, kind, pin, 5, [13, 5], ground, () => clear);
  expect(fit('shipwreck')).toBeUndefined();
  town.cover.push({ cls: 'beach', shape: beach });
  expect(containsSite(beach, fit('shipwreck')!)).toBe(true);
  expect(fit('watermill')).toBeUndefined();
  expect(fit('shipwreck', false)).toBeUndefined();
});
