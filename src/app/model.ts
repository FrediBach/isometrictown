import { Camera } from '../camera';
import type { LngLat } from '../geo';
import { imageUnlocked } from './invite';
import { PALETTES } from '../palettes';
import { DEFAULT_SETTINGS, DETAIL_LAYERS, DETAIL_MAX, DETAIL_MIN, LAYERS, PEN_COUNT, SHEETS, type LayerId, type Settings } from '../settings';
import { STYLES } from '../styles';
import { phaseName } from '../decay';
import { fitImage, toImage } from '../image-fit';
import { newMask, validMasks, type ImageMask, type MaskShape } from '../image-masks';
import { validPins } from '../image-pins';
import { PANEL_GAP_MAX, PANELS_MAX } from '../panels';

const STORE = 'isometrictown:settings';

export type Preset = { name: string; country: string; center: LngLat; bearing: number; scale: number };
/**
 * Places to try. Small, low towns with a clear plan (ring walls, star forts,
 * canals, a lake shore) draw best; there is no terrain, so steep hill towns and
 * tall downtowns lose what makes them interesting. One per regional style where
 * it can be helped.
 */
export const PRESETS: Preset[] = [
  { name: 'Mollis', country: 'Switzerland', center: [9.0744, 47.0934], bearing: 35, scale: 1000 },
  { name: 'Bauma', country: 'Switzerland', center: [8.8858, 47.3653], bearing: 35, scale: 1000 },
  { name: 'Lenzburg', country: 'Switzerland', center: [8.1745, 47.3876], bearing: 35, scale: 1000 },
  { name: 'Wädenswil', country: 'Switzerland', center: [8.6738, 47.2302], bearing: 35, scale: 1000 },
  { name: 'Betschwanden', country: 'Switzerland', center: [9.0267, 46.9462], bearing: 35, scale: 1000 },
  { name: 'Amsterdam', country: 'Netherlands', center: [4.8907, 52.3603], bearing: 35, scale: 1000 },
  { name: 'Nördlingen', country: 'Germany', center: [10.4878, 48.8518], bearing: 30, scale: 2500 },
  { name: 'Bourtange', country: 'Netherlands', center: [7.1918, 53.0068], bearing: 20, scale: 1800 },
  { name: 'Palmanova', country: 'Italy', center: [13.3099, 45.9054], bearing: 0, scale: 3200 },
  { name: 'Neuf-Brisach', country: 'France', center: [7.5278, 48.0174], bearing: 45, scale: 2400 },
  { name: 'Hallstatt', country: 'Austria', center: [13.6488, 47.5622], bearing: 300, scale: 800 },
  { name: 'Venice', country: 'Italy', center: [12.3345, 45.4411], bearing: 40, scale: 1050 },
  { name: 'Rye', country: 'England', center: [0.7335, 50.9503], bearing: 25, scale: 900 },
  { name: 'Ærøskøbing', country: 'Denmark', center: [10.4119, 54.8876], bearing: 40, scale: 900 },
  { name: 'Shirakawa-go', country: 'Japan', center: [136.906, 36.2565], bearing: 20, scale: 1500 },
  { name: 'Nantucket', country: 'USA', center: [-70.099, 41.2838], bearing: 35, scale: 1000 },
  { name: 'Mexico City', country: 'Mexico', center: [-99.088, 19.4195], bearing: 35, scale: 1600 },
  { name: 'Aubervilliers', country: 'France', center: [2.3862, 48.9087], bearing: 35, scale: 1600 },
  { name: 'Sun Lakes', country: 'USA', center: [-111.8669, 33.2089], bearing: 35, scale: 3100 },
  { name: 'Jumeirah Village Circle', country: 'UAE', center: [55.2042, 25.059], bearing: 35, scale: 4300 },
  { name: 'Pointe-Noire', country: 'Congo', center: [11.8573, -4.7935], bearing: 35, scale: 1500 },
  { name: 'La Plata', country: 'Argentina', center: [-57.9543, -34.9213], bearing: 35, scale: 12000 },
  { name: 'Sułoszowa', country: 'Poland', center: [19.7107, 50.2728], bearing: 35, scale: 1600 },
  { name: 'Sapporo', country: 'Japan', center: [141.3505, 43.0612], bearing: 35, scale: 3050 },
  { name: 'Kowloon', country: 'Hong Kong', center: [114.1848, 22.3151], bearing: 35, scale: 1550 },
  { name: 'Lemmer', country: 'Netherlands', center: [5.694, 52.8555], bearing: 35, scale: 775 },
  { name: 'Sun City', country: 'USA', center: [-112.2916, 33.618], bearing: 35, scale: 3100 },
  { name: 'Celebration', country: 'USA', center: [-81.5428, 28.322], bearing: 35, scale: 1100 },
  { name: 'Cupertino', country: 'USA', center: [-122.0098, 37.3386], bearing: 35, scale: 2100 },
  { name: 'Pyongyang', country: 'North Korea', center: [125.8468, 39.0135], bearing: 35, scale: 2100 },
];

export const MONO_INK = '#1b1e23';

export function loadSettings(): Settings {
  let s: Settings = { ...DEFAULT_SETTINGS, pens: [...DEFAULT_SETTINGS.pens] };
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null');
    if (saved && typeof saved === 'object') {
      s = { ...s, ...saved };
      // Keep an explicitly adjusted sun from before automatic lighting was added.
      if (saved.autoSun === undefined && typeof saved.sunAngle === 'number' && saved.sunAngle !== DEFAULT_SETTINGS.sunAngle) s.autoSun = false;
    }
  } catch {
    /* storage can be unavailable */
  }
  const parts = location.hash.slice(1).split('/');
  const h = parts.slice(0, 5).map(Number);
  if (h.length >= 2 && h.every((v) => Number.isFinite(v))) {
    // A seventh part, even an empty one, means the link carries the whole drawing,
    // so settings it leaves out are defaults, not whatever this browser last used.
    if (parts.length >= 7) s = { ...s, ...shared(DEFAULT_SETTINGS), ...fromQuery(parts.slice(6).join('/')) };
    s.center = [h[1], h[0]];
    if (h.length >= 3) s.bearing = ((h[2] % 360) + 360) % 360;
    if (h.length >= 4 && h[3] >= 300) s.scale = h[3];
    if (h.length >= 5 && h[4] > 0) s.seed = Math.round(h[4]);
    s.place = decodePlace(parts[5] ?? '') || 'Somewhere';
  }
  if (!Number.isFinite(s.detail) || s.detail <= 0) s.detail = DEFAULT_SETTINGS.detail;
  s.humanize = Number.isFinite(s.humanize) ? Math.max(0, Math.min(1, s.humanize)) : 0;
  s.abandon = Number.isFinite(s.abandon) ? Math.max(0, Math.min(1, s.abandon)) : 0;
  s.pens = migratePens(s.pens);
  s.layerPens = Object.fromEntries(Object.entries(s.layerPens ?? {}).filter(([key, value]) =>
    Object.hasOwn(LAYERS, key) && Number.isInteger(value) && value >= 0 && value < PEN_COUNT));
  s.customLayerPens = s.customLayerPens === true;
  s.layerDetail = Object.fromEntries(Object.entries(s.layerDetail ?? {}).filter(([key, value]) =>
    DETAIL_LAYERS.includes(key as LayerId) && Number.isFinite(value) && value >= DETAIL_MIN && value <= DETAIL_MAX));
  s.customLayerDetail = s.customLayerDetail === true;
  s.customBackground = s.customBackground === true;
  if (typeof s.background !== 'string' || !/^#[0-9a-f]{6}$/i.test(s.background)) s.background = DEFAULT_SETTINGS.background;
  s.seedLocks = Object.fromEntries(Object.entries(s.seedLocks ?? {}).filter(([key, value]) =>
    /^-?\d+,-?\d+$/.test(key) && Number.isInteger(value) && value > 0));
  if (!SHEETS[s.sheet]) s.sheet = 'a3';
  s.panelCols = Math.round(within(s.panelCols, 1, PANELS_MAX, 1));
  s.panelRows = Math.round(within(s.panelRows, 1, PANELS_MAX, 1));
  s.panelGap = within(s.panelGap, 0, PANEL_GAP_MAX, DEFAULT_SETTINGS.panelGap);
  if (s.style !== 'auto' && !STYLES[s.style]) s.style = 'auto';
  validateImage(s);
  return s;
}

const oneOf = <T extends string>(v: unknown, options: readonly T[], def: T): T => (options.includes(v as T) ? (v as T) : def);
const within = (v: unknown, lo: number, hi: number, def: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : def);

/** Image-mode settings from storage or a link: known values, numbers in range, and an id that looks like one. */
function validateImage(s: Settings): void {
  const d = DEFAULT_SETTINGS;
  s.source = oneOf(s.source, ['map', 'image'], d.source);
  // Image mode is by invitation: a stored setting or a link doesn't open it in a browser that hasn't been let in.
  if (s.source === 'image' && !imageUnlocked()) s.source = 'map';
  s.imageCreator = typeof s.imageCreator === 'string' ? s.imageCreator.trim().slice(0, 60) : '';
  s.imageCoordinates = s.imageCoordinates === true;
  s.imageLatitude = within(s.imageLatitude, -85, 85, d.imageLatitude);
  s.imageLongitude = within(s.imageLongitude, -180, 180, d.imageLongitude);
  s.imageFit = oneOf(s.imageFit, ['fill', 'fit'], d.imageFit);
  // Older links and saved drawings name the endpoints. Links carry numbers as text.
  const fabric: unknown = s.fabric;
  const mix = typeof fabric === 'string' && fabric.trim() ? Number(fabric) : fabric;
  if (fabric === 'organic') s.fabric = 0;
  else if (fabric === 'grid') s.fabric = 1;
  else s.fabric = typeof mix === 'number' && Number.isFinite(mix) ? Math.max(0, Math.min(1, mix)) : 'auto';
  if (typeof s.image !== 'string' || !/^([0-9a-f]{16})?$/.test(s.image)) s.image = '';
  if (typeof s.imageName !== 'string') s.imageName = '';
  s.imageName = s.imageName.slice(0, 80);
  const f = Array.isArray(s.imageFocus) ? s.imageFocus : [];
  s.imageFocus = [within(f[0], 0, 1, 0.5), within(f[1], 0, 1, 0.5)];
  s.imageLight = within(s.imageLight, -1, 1, d.imageLight);
  s.imageContrast = within(s.imageContrast, 0.5, 2, d.imageContrast);
  s.imageColour = within(s.imageColour, 0, 1, d.imageColour);
  for (const key of ['buildingDensity', 'imageDensity', 'imageTownBias', 'imageWater'] as const) s[key] = within(s[key], -1, 1, d[key]);
  for (const key of ['imageDistrictSize', 'imageStreetSpacing'] as const) s[key] = within(s[key], 0.5, 2, d[key]);
  for (const key of ['imageRelief', 'imageHatching', 'imageContours', 'imageRoadWinding', 'imageFloorplans', 'imageNeighbours', 'imageHighlight'] as const) {
    s[key] = within(s[key], 0, 1, d[key]);
  }
  s.imageRoundabouts = within(s.imageRoundabouts, 0, 2, d.imageRoundabouts);
  s.imageAmenities = within(s.imageAmenities, 0, 2, d.imageAmenities);
  s.imagePreserveSpace = s.imagePreserveSpace === true;
  s.likeness = within(s.likeness, 0, 1, d.likeness);
  s.imageMasks = validMasks(s.imageMasks);
  s.imagePins = validPins(s.imagePins);
}

/**
 * What a drawing made from an image starts with, the first time: a coarser scale fits more houses
 * under the image, a higher view shifts less of it up the sheet, and the title starts hidden. Each applies only while the setting is still at its default.
 */
export const IMAGE_DEFAULTS: Partial<Settings> = { scale: 2500, tilt: 40, title: false };

/** The settings on switching to image mode, with the image defaults for whatever hasn't been changed. */
export function toImageMode(set: Settings): Settings {
  const next: Settings = { ...set, source: 'image' };
  for (const [k, v] of Object.entries(IMAGE_DEFAULTS) as [keyof Settings, never][]) if (set[k] === DEFAULT_SETTINGS[k]) next[k] = v;
  return next;
}

/** Restore a shared image with its saved crop and title, or centre a newly chosen picture. */
export function selectPicture(set: Settings, pic: { id: string; name: string }): Settings {
  return pic.id === set.image ? set : { ...set, image: pic.id, imageName: pic.name, imageFocus: [0.5, 0.5] };
}

/** Start a shape on the part of the picture showing on a central sheet, clear of its margins. */
export function newMaskOnSheet(shape: MaskShape, set: Settings, picture: { w: number; h: number }): ImageMask {
  const { w, h } = picture;
  const cam = new Camera(set);
  const placed = fitImage(cam.rect, w, h, set.imageFit, set.imageFocus);
  const { rows, cols } = cam.layout;
  const [left, top, right, bottom] = cam.panels[Math.floor((rows - 1) / 2) * cols + Math.floor((cols - 1) / 2)];
  const [x0, y0] = toImage(placed, Math.max(left, placed.x), Math.max(top, placed.y));
  const [x1, y1] = toImage(placed, Math.min(right, placed.x + placed.w), Math.min(bottom, placed.y + placed.h));
  // A narrow fitted picture can lie wholly in the gap between sheets. Start on the picture itself.
  const visible = x1 > x0 && y1 > y0 ? [x0, y0, x1, y1] as const : undefined;
  return newMask(shape, set.imageMasks, w, h, visible);
}

/** A place name from the link; a broken escape (a link cut short) keeps the text as it came. */
function decodePlace(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Saved sets from before water had its own pen hold four colours, the first one
 * drawing both shadows and water. A set that was a preset becomes that preset;
 * any other keeps its look, with the old pen drawing both again.
 */
function migratePens(pens: unknown): Settings['pens'] {
  if (!Array.isArray(pens) || !pens.every((c) => typeof c === 'string')) return [...DEFAULT_SETTINGS.pens];
  if (pens.length === PEN_COUNT) return pens as Settings['pens'];
  if (pens.length !== 4) return [...DEFAULT_SETTINGS.pens];
  const [shared, ...rest] = pens.map((c) => c.toLowerCase());
  const same = (a: string[], b: string[]) => a.every((c, i) => c === b[i]);
  const preset = PALETTES.find(({ pens: p }) => same(rest, p.slice(2)) && (p[0] === shared || p[1] === shared));
  return preset ? [...preset.pens] : [shared, shared, ...rest] as Settings['pens'];
}

export function persist(set: Settings): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(set));
  } catch {
    /* ignore */
  }
  const [lng, lat] = set.center;
  const hash = `#${lat.toFixed(5)}/${lng.toFixed(5)}/${Math.round(set.bearing)}/${Math.round(set.scale)}/${set.seed}/${encodeURIComponent(set.place)}/${toQuery(set)}`;
  history.replaceState(null, '', hash);
}

/** Every setting back to its default, staying at the same place, or with the same image in image mode. */
export function defaultsAt(set: Settings): Settings {
  const out: Settings = { ...structuredClone(DEFAULT_SETTINGS), center: set.center, place: set.place, image: set.image, imageName: set.imageName };
  return set.source === 'image' ? { ...out, source: 'image', ...IMAGE_DEFAULTS } : out;
}

/** Whether anything but the place (or the image) differs from the defaults. */
export function isDefault(set: Settings): boolean {
  const d = defaultsAt(set);
  return toQuery(set) === toQuery(d) && (['bearing', 'scale', 'seed', 'speed'] as const).every((k) => set[k] === d[k]);
}

/** Keys the hash path already carries, or that belong to this machine rather than the drawing. */
const UNSHARED = new Set<keyof Settings>(['center', 'place', 'bearing', 'scale', 'seed', 'speed']);
const SHARED = (Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]).filter((k) => !UNSHARED.has(k));

function shared(set: Settings): Partial<Settings> {
  const out: Record<string, unknown> = {};
  for (const k of SHARED) {
    const v = set[k];
    out[k] = Array.isArray(v) ? [...v] : v && typeof v === 'object' ? { ...v } : v;
  }
  return out as Partial<Settings>;
}

// Readable in the address bar: these are safe in a URL fragment.
const esc = (v: string) => encodeURIComponent(v).replace(/%2C/g, ',').replace(/%3A/g, ':').replace(/%3B/g, ';');

function encodeValue(k: keyof Settings, v: Settings[keyof Settings]): string {
  if (k === 'pens') return (v as string[]).map((c) => c.replace('#', '')).join(',');
  if (k === 'imageFocus') return (v as number[]).map((n) => Number(n.toFixed(4))).join(',');
  if (k === 'background') return (v as string).replace('#', '');
  if (k === 'layerPens' || k === 'layerDetail') return Object.entries(v as object).map(([l, p]) => `${l}:${p}`).join(',');
  if (k === 'imageMasks' || k === 'imagePins') return (v as unknown[]).length ? esc(JSON.stringify(v, (_, x) => (typeof x === 'number' ? Number(x.toFixed(4)) : x))) : '';
  if (k === 'seedLocks') return Object.entries(v as object).map(([key, seed]) => `${key}:${seed}`).join(';');
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (typeof v === 'number') return String(Number(v.toFixed(4)));
  return esc(String(v));
}

/** The settings that differ from the defaults, as `key=value&…`. */
function toQuery(set: Settings): string {
  const out: string[] = [];
  for (const k of SHARED) {
    const v = encodeValue(k, set[k]);
    if (v !== encodeValue(k, DEFAULT_SETTINGS[k]) || (k === 'autoSun' && set.sunAngle !== DEFAULT_SETTINGS.sunAngle)) out.push(`${k}=${v}`);
  }
  return out.join('&');
}

/** Read `toQuery()` back. Unknown keys and values of the wrong kind are dropped; `loadSettings()` validates the rest. */
function fromQuery(query: string): Partial<Settings> {
  const out: Record<string, unknown> = {};
  for (const pair of query.split('&')) {
    const at = pair.indexOf('=');
    if (at < 1) continue;
    const k = pair.slice(0, at) as keyof Settings;
    const raw = pair.slice(at + 1);
    if (!SHARED.includes(k)) continue;
    let text: string;
    try {
      text = decodeURIComponent(raw);
    } catch {
      continue;
    }
    const def = DEFAULT_SETTINGS[k];
    if (k === 'pens') {
      const pens = text.split(',').map((c) => `#${c}`);
      if (pens.length === PEN_COUNT && pens.every((c) => /^#[0-9a-f]{6}$/i.test(c))) out.pens = pens;
    } else if (k === 'background') out.background = `#${text}`;
    else if (k === 'imageMasks' || k === 'imagePins') {
      try {
        out[k] = text ? JSON.parse(text) : [];
      } catch {
        /* a link cut short: no masks */
      }
    }
    else if (k === 'imageFocus') {
      const f = text.split(',').map(Number);
      if (f.length === 2 && f.every(Number.isFinite)) out.imageFocus = f;
    }
    else if (k === 'layerPens' || k === 'layerDetail' || k === 'seedLocks') {
      const map: Record<string, number> = {};
      for (const item of text.split(k === 'seedLocks' ? ';' : ',')) {
        const i = item.lastIndexOf(':');
        if (i > 0) map[item.slice(0, i)] = Number(item.slice(i + 1));
      }
      out[k] = map;
    } else if (typeof def === 'boolean') {
      if (text === '1' || text === '0') out[k] = text === '1';
    } else if (typeof def === 'number') {
      const n = Number(text);
      if (text !== '' && Number.isFinite(n)) out[k] = n;
    } else if (typeof def === 'string') out[k] = text;
  }
  if (out.sunAngle !== undefined && out.autoSun === undefined) out.autoSun = false;
  return out as Partial<Settings>;
}

// Scale slider is logarithmic between 1:400 and 1:12000.
const SCALE_MIN = 400;
const SCALE_MAX = 12000;
export const toSlider = (scale: number) => Math.round((Math.log(scale / SCALE_MIN) / Math.log(SCALE_MAX / SCALE_MIN)) * 1000);
export const fromSlider = (v: number) => {
  const raw = SCALE_MIN * (SCALE_MAX / SCALE_MIN) ** (v / 1000);
  const step = raw < 1000 ? 25 : raw < 5000 ? 50 : 250;
  return Math.round(raw / step) * step;
};

export type NumberKey = 'imageLight' | 'imageContrast' | 'imageColour' | 'imageRelief' | 'buildingDensity' | 'imageDensity' | 'imageHatching' | 'imageContours' | 'imageFloorplans' | 'imageNeighbours' | 'imageRoundabouts' | 'imageAmenities' | 'imageTownBias' | 'imageDistrictSize' | 'imageWater' | 'imageStreetSpacing' | 'imageRoadWinding' | 'imageHighlight' | 'likeness' | 'humanize' | 'bearing' | 'tilt' | 'scale' | 'heightScale' | 'detail' | 'pitched' | 'trees' | 'cars' | 'abandon' | 'sunAngle' | 'sunHeight' | 'margin' | 'panelGap' | 'penWidth' | 'speed' | 'titleSize' | 'titleWeight' | 'titleDepth' | 'titleTrack' | 'titleLift' | 'titleStreet' | 'titleSlide' | 'titleTurn' | 'titleReveal';
export type BoolKey = 'imageCoordinates' | 'imagePreserveSpace' | 'windows' | 'roofHatch' | 'rooftops' | 'details' | 'osmTags' | 'lamps' | 'paths' | 'rails' | 'water' | 'parks' | 'ground' | 'markings' | 'power' | 'life' | 'shadows' | 'autoSun' | 'shadeWalls' | 'frame' | 'marginalia' | 'mono' | 'customLayerPens' | 'customLayerDetail' | 'customBackground' | 'title' | 'titleFront' | 'titleClear' | 'titleShade' | 'titleRound';

const percent = (v: number) => `${Math.round(v * 100)}%`;

/** Street pattern readout shared by the drawing and its masks. */
export const patternLabel = (grid: number) => grid === 0 ? 'Organic' : grid === 1 ? 'Grid' : `${percent(grid)} grid`;

export const FORMAT: Record<NumberKey, (v: number) => string> = {
  imageLight: (v) => (v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2)),
  imageContrast: (v) => `${v.toFixed(2)}×`,
  imageColour: (v) => `${Math.round(v * 100)}%`,
  imageRelief: percent,
  buildingDensity: (v) => v === 0 ? 'Normal' : `${percent(Math.abs(v))} ${v < 0 ? 'sparser' : 'denser'}`,
  imageDensity: percent,
  imageHatching: percent,
  imageContours: percent,
  imageFloorplans: percent,
  imageNeighbours: percent,
  imageTownBias: (v) => v === 0 ? 'Balanced' : `${percent(Math.abs(v))} ${v < 0 ? 'countryside' : 'town'}`,
  imageDistrictSize: (v) => `${v.toFixed(2)}×`,
  imageWater: (v) => v === 0 ? 'Balanced' : `${percent(Math.abs(v))} ${v < 0 ? 'drier' : 'wetter'}`,
  imageStreetSpacing: (v) => `${v.toFixed(2)}×`,
  imageRoadWinding: percent,
  imageRoundabouts: percent,
  imageAmenities: (v) => (v === 0 ? 'Pins only' : percent(v)),
  imageHighlight: (v) => v === 1 ? 'Transparency only' : percent(v),
  likeness: (v) => `${Math.round(v * 100)}%`,
  bearing: (v) => `${Math.round(v)}°`,
  tilt: (v) => `${Math.round(v)}°`,
  scale: (v) => `1:${Math.round(v).toLocaleString('en')}`,
  heightScale: (v) => `${v.toFixed(2)}×`,
  humanize: (v) => `${Math.round(v * 100)}%`,
  detail: (v) => `${v.toFixed(2)}×`,
  pitched: (v) => v.toFixed(2),
  trees: (v) => v.toFixed(2),
  cars: (v) => v.toFixed(2),
  abandon: (v) => (v <= 0 ? 'Lived in' : `${phaseName(v)} · ${Math.round(v * 100)}%`),
  sunAngle: (v) => `${Math.round(v)}°`,
  sunHeight: (v) => `${Math.round(v)}°`,
  margin: (v) => `${Math.round(v)} mm`,
  panelGap: (v) => `${Math.round(v)} mm`,
  penWidth: (v) => `${v.toFixed(2)} mm`,
  speed: (v) => `${Math.round(v)} mm/s`,
  titleSize: (v) => `${Math.round(v * 100)}%`,
  titleWeight: (v) => v.toFixed(1),
  titleDepth: (v) => `${v.toFixed(2)}×`,
  titleTrack: (v) => v.toFixed(1),
  titleLift: (v) => `${v.toFixed(2)}×`,
  titleStreet: (v) => (v <= 1 ? 'Best' : `No. ${Math.round(v)}`),
  titleSlide: (v) => (v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2)),
  titleTurn: (v) => `${Math.round(v)}°`,
  titleReveal: (v) => `${Math.round(v * 100)}%`,
};

/** Keys that move the red footprint on the locator map. */
export const VIEW_KEYS = new Set<keyof Settings>(['bearing', 'tilt', 'scale', 'sheet', 'landscape', 'margin', 'marginalia', 'panelCols', 'panelRows', 'panelGap']);
/** Keys that change the footprint's size, so the map refits to it. */
export const REFIT_KEYS = new Set<keyof Settings>(['scale', 'sheet', 'landscape', 'tilt', 'marginalia', 'panelCols', 'panelRows', 'panelGap']);

export function minutes(seconds: number): string {
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

export const metres = (mm: number) => `${(mm / 1000).toFixed(1)} m`;
export const num = (n: number) => n.toLocaleString('en');

export function slug(text: string): string {
  return (
    text
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'town'
  );
}
