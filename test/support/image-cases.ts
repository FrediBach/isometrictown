import { DEFAULT_SETTINGS, type Settings } from '@/settings';
import { PICTURES } from './pictures';

/** The settings on first switching to image mode, on A4, at the scale image mode starts at. */
const at = (name: string, more: Partial<Settings> = {}): Settings => {
  const pic = PICTURES[name]();
  return { ...structuredClone(DEFAULT_SETTINGS), source: 'image', image: pic.id, imageName: pic.name, scale: 2500, tilt: 40, power: false, sheet: 'a4', ...more };
};

/** The six image drawings used to check the planner and its plotted output. */
export const IMAGE_CASES: { id: string; picture: string; what: string; set: Settings }[] = [
  { id: 'gradient', picture: 'gradient', what: 'A ramp from light to dark', set: at('gradient') },
  { id: 'disc', picture: 'disc', what: 'A dark disc on light, fitted with free ground beside it', set: at('disc', { imageFit: 'fit' }) },
  { id: 'bands', picture: 'bands', what: 'Three bands of colour, in British style', set: at('bands', { style: 'british' }) },
  { id: 'stripes', picture: 'stripes', what: 'Diagonal stripes, turned and seen from higher up', set: at('stripes', { bearing: 70, tilt: 50 }) },
  { id: 'cross', picture: 'cross', what: 'A white cross on grey, one pen', set: at('cross', { mono: true }) },
  { id: 'landscape', picture: 'landscape', what: 'A soft landscape at 1:5000, cropped off-centre', set: at('landscape', { scale: 5000, imageFocus: [0.7, 0.6] }) },
];
