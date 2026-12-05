import { test } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Camera } from '@/camera';
import { drawnAs, planOf } from '@/image';
import { readImage } from '@/image-read';
import { zone } from '@/image-zones';
import { BUILT, LABELS } from '@/image-tone';
import { reachHeight } from '@/render';
import { DEFAULT_SETTINGS } from '@/settings';
import { fixturePicture, PICTURES } from '../support/pictures';

const NAMES = ['gradient', 'disc', 'stripes', 'cross', 'landscape', 'fields', 'astronaut', 'logo'];

test('probe', () => {
  const lines: string[] = [''.padEnd(14) + NAMES.map((n) => n.padStart(13)).join('')];
  for (const likeness of [0.6, 1]) for (const scale of [1000, 2500, 5000, 8000]) {
    const row = [`L${likeness} 1:${scale}`.padEnd(14)];
    for (const name of NAMES) {
      const pic = name === 'astronaut' || name === 'logo' ? fixturePicture(name) : PICTURES[name]();
      const set = drawnAs({ ...structuredClone(DEFAULT_SETTINGS), source: 'image', image: pic.id, imageName: pic.name, scale, tilt: 40, sheet: 'a3', power: false, likeness });
      const cam = new Camera(set);
      const reference = { ...set, pens: DEFAULT_SETTINGS.pens, customBackground: false };
      const target = readImage(pic, reference, cam.rect);
      const b = cam.region(reachHeight(set));
      const zones = zone(target, reference, cam, [b[0] - 150, b[1] - 150, b[2] + 150, b[3] + 150]);
      const plan = planOf({ zones, target, cam, set });
      const works = plan.shares[LABELS.indexOf('works')], water = plan.shares[LABELS.indexOf('water')];
      const built = LABELS.reduce((a, l, i) => a + (BUILT.has(l) ? plan.shares[i] : 0), 0);
      row.push(`${(built ? (100 * works) / built : 0).toFixed(1)}/${(100 * water).toFixed(0)}`.padStart(13));
    }
    lines.push(row.join(''));
  }
  writeFileSync(process.env.PROBE_OUT!, `industry % of built / water % of sheet\n${lines.join('\n')}\n`);
}, 600000);
