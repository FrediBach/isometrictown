/**
 * The likeness lab: draws towns from pictures at a run of scales, headless, and scores how like
 * each picture the drawing is. `npm run likeness` drives it through `lab/likeness.mjs`.
 */
import { schoolPavements } from './school-pavements';
import { lotAccess } from './lot-access';
import { StreetDistances } from './street-distances';
import { schoolHomeCells, schoolStreetLegs } from './school-homes';
import { imageFeatures } from './image-features';
import { imageScene, plausibility, type Picture, type Scene } from '../src/image';
import type { StationAttempt } from '../src/image-rail';
import { centre } from '../src/image-check';
import { toRing } from '../src/geo';
import type { ImageMask } from '../src/image-masks';
import { activePins } from '../src/image-pins';
import { TARGET_CELL } from '../src/image-read';
import { blur, coverage, LABELS, likeness, oklab, toGamma, type Label, type Likeness } from '../src/image-tone';
import { ZONES } from '../src/image-plan';
import { predict } from '../src/image-tune';
import { labelAt, type Zones } from '../src/image-zones';
import { RANKS, sitesOf } from '../src/image-siting';
import { PAIRS } from '../src/image-adjacency-data';
import { streetRules } from '../src/image-streets';
import { PALETTES } from '../src/palettes';
import { plan, toSvg } from '../src/plot';
import { render } from '../src/render';
import { DEFAULT_SETTINGS, type Settings } from '../src/settings';
import { IMAGE_CASES } from '../test/support/image-cases';
import { fixturePicture, PICTURES as synthetic } from '../test/support/pictures';
import { zoningMasks } from '../test/support/zoning-masks';
import { measure, type SheetStats } from './metrics';

export const PICTURES: Record<string, () => Picture> = { ...synthetic, astronaut: () => fixturePicture('astronaut'), logo: () => fixturePicture('logo') };
export const SCALES = [1000, 2500, 5000, 8000];
/** The reference drawings and their individual camera, crop, style and scale. */
export const REFERENCE = new Map(IMAGE_CASES.map(c => [c.id, c.set]));

export type LikenessOptions = { referenceCases?: boolean; maskSeed?: number; tuned?: boolean; likeness?: number; relief?: number; buildingDensity?: number; density?: number; hatching?: number; contours?: number; floorplans?: number; townBias?: number; water?: number; districtSize?: number; streetSpacing?: number; neighbours?: number; roundabouts?: number; amenities?: number; preserveSpace?: boolean; highlight?: number; pens?: string; sheet?: Settings['sheet']; detail?: number; penWidth?: number };
/** An RGB image, 8 bits a channel, for writing out. */
export type Rgb = { w: number; h: number; data: Uint8Array };
export type LikenessResult = {
  picture: string;
  scale: number;
  svg: string;
  likeness: Likeness;
  /** Milliseconds per step. */
  ms: { read: number; zone: number; layout: number; render: number; plan: number; score: number; total: number };
  stats: SheetStats;
  counts: Record<string, number>;
  rect: [number, number, number, number];
  /** What the drawing should look like, and what it does look like, both seen from arm's length. */
  look: Rgb;
  squint: Rgb;
  /** The picture itself. */
  source: Rgb;
  /** The target's tone with its edges in red, bright lines in yellow and dark lines in blue. */
  edges: Rgb;
  /** The land plan as it lands on the sheet, a colour per label. */
  zones: Rgb;
  /** Requested masks, with the share of each exposed interior that received its zone. */
  maskCoverage?: { mask: ImageMask; cells: number; matched: number }[];
  /** Share of the ground in each label. */
  shares: Partial<Record<Label, number>>;
  /** How typical the land plan's borders are of real towns, nats per border (higher is more typical). */
  realism: number;
  /** Streets in the network, and breaches of the street rules (§10.5). */
  streets: number;
  features: Record<string, number>;
  /** What the town has of each kind a pin can place, counted where it shows on the sheet. */
  sites: Record<string, number>;
  /** Where each of those shows on the sheet, mm, for close-ups. */
  sitesAt: { kind: string; sx: number; sy: number }[];
  stationAttempts: StationAttempt[];
  stationMap?: string;
  schools: ReturnType<typeof schoolReport>;
  schoolMap?: string;
  schoolHomeMap?: string;
  farms: ReturnType<typeof farmReport>;
  farmMap?: string;
  /** The settlements in the plan, largest first: rank, homes, and whether they run off the plan. */
  settlements: string[];
  violations: string[];
  /** Blocks and lots laid out, and what makes the town implausible (§11.4). */
  blocks: number;
  lots: number;
  implausible: string[];
  /**
   * How well the drawing's lightness follows the image's, seen from across the room: a Pearson
   * correlation, which unlike the score doesn't depend on how the target's range is set.
   */
  corr: number;
  /** Each pen's mean coverage as the predictor has it and as drawn: the calibration guard (§7.3). */
  guard: { predicted: number[]; drawn: number[] };
};


/** The settings a case is drawn with: the app's defaults in image mode, as on first switching to it, at this scale. */
export function caseSettings(pic: Picture, scale: number, o: LikenessOptions = {}, defaults: Settings = { ...DEFAULT_SETTINGS, tilt: 40, power: false, sheet: 'a3' }): Settings {
  const pens = o.pens ? PALETTES.find((p) => p.name.toLowerCase() === o.pens!.toLowerCase())?.pens : undefined;
  if (o.pens && !pens) throw new Error(`No palette "${o.pens}". Try: ${PALETTES.map((p) => p.name.toLowerCase()).join(', ')}`);
  return {
    ...structuredClone(defaults),
    source: 'image',
    image: pic.id,
    imageName: pic.name,
    scale,
    sheet: o.sheet ?? defaults.sheet,
    likeness: o.likeness ?? defaults.likeness,
    imageRelief: o.relief ?? defaults.imageRelief,
    buildingDensity: o.buildingDensity ?? defaults.buildingDensity,
    imageDensity: o.density ?? defaults.imageDensity,
    imageHatching: o.hatching ?? defaults.imageHatching,
    imageFloorplans: o.floorplans ?? defaults.imageFloorplans,
    imageTownBias: o.townBias ?? defaults.imageTownBias,
    imageDistrictSize: o.districtSize ?? defaults.imageDistrictSize,
    imageWater: o.water ?? defaults.imageWater,
    imageStreetSpacing: o.streetSpacing ?? defaults.imageStreetSpacing,
    imageNeighbours: o.neighbours ?? defaults.imageNeighbours,
    imageRoundabouts: o.roundabouts ?? defaults.imageRoundabouts,
    imageAmenities: o.amenities ?? defaults.imageAmenities,
    imageContours: o.contours ?? defaults.imageContours,
    imagePreserveSpace: o.preserveSpace ?? defaults.imagePreserveSpace,
    imageHighlight: o.highlight ?? defaults.imageHighlight,
    detail: o.detail ?? defaults.detail,
    penWidth: o.penWidth ?? defaults.penWidth,
    pens: pens ? [...pens] : [...defaults.pens],
  };
}

/** Linear RGB planes to 8-bit sRGB. */
function rgb(planes: Float32Array[], w: number, h: number): Rgb {
  const data = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) data[i * 3 + c] = Math.round(Math.max(0, Math.min(1, toGamma(planes[c][i]))) * 255);
  return { w, h, data };
}

/** Draw one picture at one scale and score it. */
export function runCase(name: string, scale: number, o: LikenessOptions = {}): LikenessResult {
  const pic = PICTURES[name]();
  const set = caseSettings(pic, scale, o, o.referenceCases ? REFERENCE.get(name) : undefined);
  if (o.maskSeed !== undefined) set.imageMasks = zoningMasks(name, o.maskSeed, pic.w, pic.h);
  const marks: [string, number][] = [];
  const t0 = performance.now();
  const scene = imageScene(pic, set, (note) => marks.push([note, performance.now()]), o.tuned);
  const t1 = performance.now();
  const at = (note: string) => marks.find(([n]) => n === note)?.[1];
  const reading = at('Reading the image'), zoning = at('Zoning the ground'), streets = at('Laying out streets');
  const read = reading === undefined ? 0 : (zoning ?? streets ?? t1) - reading;
  const zoned = zoning === undefined ? 0 : (streets ?? t1) - zoning;
  const tally = new Map<string, number[][]>();
  const drawing = render(scene.town, scene.set, scene.frame, scene.style, undefined, scene.region.left, tally, scene.target, scene.masks);
  const t2 = performance.now();
  const planned = plan(drawing.pens, scene.set);
  const svg = toSvg(planned.pens, scene.set, scene.cam.sheet);
  const t3 = performance.now();
  const t = scene.target;
  const cov = coverage(drawing.pens, { x0: t.x0, y0: t.y0, cell: TARGET_CELL, W: t.W, H: t.H }, scene.set.penWidth, scene.set.mono);
  const scored = likeness(cov, t, scene.set, t.paper - t.dark);
  const t4 = performance.now();
  const stats = measure(tally, scene.cam.rect, scene.set.penWidth, scene.set.speed);
  const predicted = scene.prediction ?? predict(structuredClone(scene.blocks), scene.zones, t, scene.cam, scene.set, scene.box);
  const source: Rgb = { w: pic.w, h: pic.h, data: new Uint8Array(pic.w * pic.h * 3) };
  for (let i = 0; i < pic.w * pic.h; i++) {
    const a = pic.rgba[i * 4 + 3] / 255;
    for (let c = 0; c < 3; c++) source.data[i * 3 + c] = Math.round(pic.rgba[i * 4 + c] * a + 255 * (1 - a));
  }
  const edges: Rgb = { w: t.W, h: t.H, data: new Uint8Array(t.W * t.H * 3) };
  const zones: Rgb = { w: t.W, h: t.H, data: new Uint8Array(t.W * t.H * 3) };
  const layers = scene.masks?.zones;
  const maskCoverage = o.maskSeed === undefined ? undefined : set.imageMasks.map(mask => ({ mask, cells: 0, matched: 0 }));
  for (let i = 0; i < t.W * t.H; i++) {
    const g = Math.round(255 * (0.35 + 0.65 * t.tone[i]));
    edges.data.set(t.edge[i] > 0 ? [230, 40, 40] : t.ridge[i] > 0 ? [230, 200, 0] : t.ridge[i] < 0 ? [40, 80, 230] : [g, g, g], i * 3);
    const [gx, gy] = scene.cam.ground(t.x0 + ((i % t.W) + 0.5) * t.cell, t.y0 + (Math.floor(i / t.W) + 0.5) * t.cell);
    const l = labelAt(scene.zones, gx, gy);
    zones.data.set(l ? ZONES[l].colour : [255, 255, 255], i * 3);
    if (layers && maskCoverage) {
      // Read the topmost exposed interior. A feather crossing a lower mask obscures it too.
      for (let k = layers.length - 1; k >= 0; k--) {
        const weight = layers[k].weights[i];
        if (weight <= 0.05) continue;
        const sample = maskCoverage[k];
        if (weight >= 0.95 * sample.mask.amount) {
          sample.cells++;
          if (l === sample.mask.zone) sample.matched++;
        }
        break;
      }
    }
  }
  const shares: Partial<Record<Label, number>> = {};
  for (const v of scene.zones.label) shares[LABELS[v]] = (shares[LABELS[v]] ?? 0) + 1 / scene.zones.label.length;
  const schools = schoolReport(scene);
  return {
    schools, schoolMap: schoolMap(scene, schools), schoolHomeMap: schoolHomeMap(scene, schools),
    picture: name,
    scale,
    svg,
    likeness: scored.likeness,
    ms: { read, zone: zoned, layout: t1 - t0 - read - zoned, render: t2 - t1, plan: t3 - t2, score: t4 - t3, total: t4 - t0 },
    stats,
    counts: drawing.counts,
    rect: scene.cam.rect,
    look: rgb(scored.views.look, t.W, t.H),
    squint: rgb(scored.views.drawing, t.W, t.H),
    source,
    edges,
    zones,
    maskCoverage,
    shares,
    realism: realism(scene.zones),
    features: imageFeatures(name, scene, pic, scored.views),
    sites: siteCounts(scene),
    sitesAt: sitesOnSheet(scene),
    stationAttempts: scene.stationAttempts,
    stationMap: stationMap(scene),
    farms: farmReport(scene),
    farmMap: farmMap(scene),
    settlements: (scene.homes?.settlements ?? []).filter((s) => s.homes >= 1).sort((a, b) => b.homes - a.homes).map((s) => `${RANKS[s.rank]} ${Math.round(s.homes)}${s.open ? ' open' : ''}`),
    streets: scene.streets.edges.length,
    violations: streetRules(scene.streets),
    blocks: scene.blocks.length,
    lots: scene.blocks.reduce((n, b) => n + b.lots.length, 0),
    implausible: plausibility(scene.town),
    corr: correlation(scored.views.drawing, scored.views.look, t),
    guard: {
      predicted: predicted.pens,
      drawn: cov.map((plane) => {
        let sum = 0;
        let w = 0;
        for (let i = 0; i < plane.length; i++)
          if (t.weight[i] > 0) {
            sum += plane[i];
            w++;
          }
        return sum / Math.max(1, w);
      }),
    },
  };
}

/**
 * How typical a land plan's borders are of real towns: the mean log-chance, nats, of the label
 * across each border given the label on this side, as the real places in the adjacency lab have it.
 */
function realism(z: Zones): number {
  const K = LABELS.length;
  const P = PAIRS.map((row, a) => {
    const sum = row.reduce((s, v, b) => s + (b === a ? 0 : v + 4), 0);
    return row.map((v) => Math.log((v + 4) / sum));
  });
  let ll = 0;
  let n = 0;
  const side = (a: number, b: number) => {
    if (a === b || a >= K || b >= K) return;
    ll += P[a][b] + P[b][a];
    n += 2;
  };
  for (let j = 0; j < z.H; j++)
    for (let i = 0; i < z.W; i++) {
      const c = j * z.W + i;
      if (i + 1 < z.W) side(z.label[c], z.label[c + 1]);
      if (j + 1 < z.H) side(z.label[c], z.label[c + z.W]);
    }
  return ll / Math.max(1, n);
}

/** Pearson correlation of two views' lightness, blurred a further 3 mm (across the room), where the target has weight. */
function correlation(drawn: Float32Array[], look: Float32Array[], t: { W: number; H: number; cell: number; weight: Float32Array }): number {
  const L = (rgb: Float32Array[]) => {
    const v = new Float32Array(t.W * t.H);
    const lab = [0, 0, 0];
    for (let i = 0; i < v.length; i++) {
      oklab(rgb[0][i], rgb[1][i], rgb[2][i], lab);
      v[i] = lab[0];
    }
    blur(v, t.W, t.H, 3 / t.cell);
    return v;
  };
  const a = L(drawn);
  const b = L(look);
  let [n, ma, mb] = [0, 0, 0];
  for (let i = 0; i < a.length; i++) if (t.weight[i] > 0) [n, ma, mb] = [n + 1, ma + a[i], mb + b[i]];
  ma /= n || 1;
  mb /= n || 1;
  let [ab, aa, bb] = [0, 0, 0];
  for (let i = 0; i < a.length; i++) if (t.weight[i] > 0) [ab, aa, bb] = [ab + (a[i] - ma) * (b[i] - mb), aa + (a[i] - ma) ** 2, bb + (b[i] - mb) ** 2];
  return ab / Math.sqrt(aa * bb || 1);
}

/** Where each thing a pin can place shows on the sheet, mm, leaving out what doesn't show. */
function sitesOnSheet(scene: Scene): { kind: string; sx: number; sy: number }[] {
  const { cam } = scene;
  const [x0, y0, x1, y1] = cam.rect;
  return Object.entries(sitesOf(scene.town)).flatMap(([kind, list]) => list.map(([x, y]) => ({ kind, sx: cam.sx(x, y), sy: cam.sy(x, y, 0) })))
    .filter(({ sx, sy }) => sx >= x0 && sx < x1 && sy >= y0 && sy < y1);
}

/** How many of each kind a pin can place the town has, where it shows on the sheet. */
function siteCounts(scene: Scene): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { kind } of sitesOnSheet(scene)) out[kind] = (out[kind] ?? 0) + 1;
  return out;
}

/** A close-up of the realised station approach, projected onto the sheet in millimetres. */
function stationMap(scene: Scene): string | undefined {
  const site = scene.stationAttempts.find(s => s.status === 'placed');
  if (!site || site.status !== 'placed') return;
  const hall = project(scene, site.footprint), platform = project(scene, site.platform), walk = project(scene, site.walk);
  const points = [...hall, ...platform, ...walk];
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const left = Math.min(...xs) - 2, top = Math.min(...ys) - 2;
  const width = Math.max(...xs) + 2 - left, height = Math.max(...ys) + 2 - top;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${top} ${width} ${height}">
<title>Walk from the street along the platform to the station door</title>
<rect x="${left}" y="${top}" width="${width}" height="${height}" fill="white"/>
<polyline points="${project(scene, site.street).join(' ')}" fill="none" stroke="#aaa" stroke-width=".8"/>
<polygon points="${hall.join(' ')}" fill="#ddd" stroke="#555" stroke-width=".25"/>
<polyline points="${platform.join(' ')}" fill="none" stroke="#555" stroke-width=".45"/>
<polyline points="${walk.join(' ')}" fill="none" stroke="#b44021" stroke-width=".32"/>
</svg>`;
}

/** Project ground outlines onto the drawing sheet. */
function project(scene: Scene, pts: number[]): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < pts.length; i += 2)
    out.push([scene.cam.sx(pts[i], pts[i + 1]), scene.cam.sy(pts[i], pts[i + 1], 0)]);
  return out;
}

/** Include the actual parcels and lanes so the survey can be read without the town in memory. */
function farmReport(scene: Scene) {
  const { placed, omittedPins, unmetTownFarms } = scene.farms;
  const fields = [...new Set(placed.map(f => f.fieldIndex))].map(index => {
    const field = scene.town.cover[index];
    return { index, kind: field.cls, rings: field.shape.map(r => r.pts) };
  });
  const lanes = [...new Set(placed.map(f => f.laneIndex))].map(index => {
    const w = scene.town.ways[index];
    return { index, kind: w.cls, width: w.width, centreline: w.pts };
  });
  return { placed: placed.map(f => ({ ...f, gapMetres: Math.hypot(f.gap[2] - f.gap[0], f.gap[3] - f.gap[1]) })),
    fields, lanes, omittedPins, unmetTownFarms };
}

/** One close-up per independent yard. A dashed line measures the missing approach. */
function farmMap(scene: Scene): string | undefined {
  const farms = scene.farms.placed;
  if (!farms.length) return;
  const cols = Math.min(4, farms.length);
  const panels = farms.map((farm, i) => {
    const yard = project(scene, farm.yard), barn = project(scene, farm.barn), gap = project(scene, farm.gap);
    const road = scene.town.ways[farm.laneIndex];
    const [lx, ly, yx, yy] = farm.gap;
    const metres = Math.hypot(yx - lx, yy - ly);
    const halfWidth = road.width / 2;
    const lanePoint = project(scene, [lx - halfWidth * (yx - lx) / metres, ly - halfWidth * (yy - ly) / metres]);
    const points = [...yard, ...gap, ...lanePoint];
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    const pad = 5 * scene.cam.s;
    const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
    const width = Math.max(...xs) + pad - x, height = Math.max(...ys) + pad - y;
    const dx = (i % cols) * 160, dy = Math.floor(i / cols) * 145;
    return `<svg x="${dx}" y="${dy}" width="155" height="120" viewBox="${x} ${y} ${width} ${height}">
<polyline points="${project(scene, road.pts).join(' ')}" fill="none" stroke="#999" stroke-width="${scene.cam.s}"/>
<polygon points="${yard.join(' ')}" fill="#ebe8db" stroke="#777" stroke-width="${scene.cam.s * .5}"/>
<polygon points="${barn.join(' ')}" fill="#777"/>
<polyline points="${gap.join(' ')}" fill="none" stroke="#b44021" stroke-width="${scene.cam.s}" stroke-dasharray="${2 * scene.cam.s} ${scene.cam.s}"/>
<circle cx="${gap[0][0]}" cy="${gap[0][1]}" r="${scene.cam.s}" fill="#b44021"/>
</svg><text x="${dx + 6}" y="${dy + 135}" font-family="sans-serif" font-size="12">Yard ${i + 1} · gap ${metres.toFixed(1)} m</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cols * 160} ${Math.ceil(farms.length / cols) * 145}"><title>Gaps from fitted farmyards to their selected lanes</title><rect width="100%" height="100%" fill="white"/>${panels.join('')}</svg>`;
}

/** Match the radial allocation at its exact siting point, retaining reservations that never became schools. */
function schoolReport(scene: Scene) {
  const network = new StreetDistances(scene.streets);
  const pavement = schoolPavements(scene.town);
  const credits = scene.homes && schoolHomeCells(scene.homes, scene.schoolCatchments, scene.town.tagged, lotAccess(scene.town));
  const allocations = new Map(scene.schoolCatchments.map(c => [c.site.join(','), c]));
  const approaches = new Map(scene.town.controls?.schoolApproaches?.map(a => [a.school.join(','), a]));
  const placed = scene.town.buildings.flatMap(b => {
    const site = b.school;
    if (!site) return [];
    const footprint = b.shape[0].pts, middle = centre(footprint);
    const key = (site.host === 'lot' ? centre(site.yard) : middle).join(',');
    const catchment = allocations.get(key) ?? null;
    allocations.delete(key);
    const path = site.host === 'street' ? site.footway : null;
    let footwayEndGapMetres: number | null = null;
    if (site.host === 'street' && path) {
      let gap = Infinity;
      for (let k = 0; k + 3 < site.street.length; k += 2)
        gap = Math.min(gap, toRing(path[2], path[3], site.street.slice(k, k + 4)));
      footwayEndGapMetres = gap;
    }
    const approach = approaches.get(middle.join(',')) ?? null;
    const credit = credits?.get(key);
    const homeCells = credit && catchment ? { ...credit, ...schoolStreetLegs(network, approach, credit.cells, catchment.radius, pavement(approach)) } : null;
    return [{ ...site, footprint, catchment, homeCells, footwayEndGapMetres, approach, crossingAdded: approach?.outcome === 'added' ? approach.streetPoint : null }];
  });
  const omittedPins = activePins(scene.set.imagePins).filter(p => p.kind === 'school' && !placed.some(s => s.pinId === p.id)).map(p => p.id);
  return { placed, omittedPins, unbuiltCatchments: [...allocations.values()] };
}

/** Project each school's own ground, associated facilities and the crossing reached from its entrance. */
function schoolMap(scene: Scene, { placed }: ReturnType<typeof schoolReport>): string | undefined {
  if (!placed.length) return;
  const cols = Math.min(4, placed.length);
  const panels = placed.map((s, i) => {
    const elements: string[] = [], points: number[][] = [];
    const shape = (pts: number[] | null, colour: string, polygon: boolean) => {
      if (!pts) return;
      const q = project(scene, pts);
      points.push(...q);
      const tag = polygon ? 'polygon' : 'polyline';
      elements.push(`<${tag} points="${q.join(' ')}" fill="${polygon ? colour : 'none'}" stroke="${colour}" stroke-width="${scene.cam.s}"/>`);
    };
    const dot = (at: number[] | null, colour: string) => {
      if (!at) return;
      const [p] = project(scene, at);
      points.push(p);
      elements.push(`<circle cx="${p[0]}" cy="${p[1]}" r="${2 * scene.cam.s}" fill="${colour}"/>`);
    };
    shape(s.yard, '#e3dfd2', true);
    if (s.host === 'lot') shape(s.frontage, '#888', false);
    else {
      points.push(...project(scene, s.street.slice(s.segmentOffset, s.segmentOffset + 4)));
      elements.push(`<polyline points="${project(scene, s.street).join(' ')}" fill="none" stroke="#888" stroke-width="${scene.cam.s}"/>`);
    }
    shape(s.footprint, '#555', true);
    if (s.host === 'lot') {
      shape(s.pitch, '#709365', true);
      if (s.gate) shape([...s.entrance, ...s.gate], '#3676a0', false);
    } else shape(s.footway, '#3676a0', false);
    dot(s.entrance, '#3676a0');
    if (s.host === 'lot') dot(s.gate, '#247449');
    if (s.approach?.from && s.crossingAdded) shape([...s.approach.from, ...s.crossingAdded], '#3676a0', false);
    dot(s.crossingAdded, '#bb452b');
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]), pad = 5 * scene.cam.s;
    const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
    const dx = i % cols * 180, dy = Math.floor(i / cols) * 138;
    return `<svg x="${dx}" y="${dy}" width="174" height="110" viewBox="${x} ${y} ${Math.max(...xs) + pad - x} ${Math.max(...ys) + pad - y}">${elements.join('')}</svg><text x="${dx + 4}" y="${dy + 127}">School ${i + 1} · ${s.catchment ? Math.round(s.catchment.homes) + ' homes' : 'no allocation'}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cols * 180} ${Math.ceil(placed.length / cols) * 138}" font-family="sans-serif" font-size="12"><title>School grounds and assigned homes</title><rect width="100%" height="100%" fill="white"/>${panels.join('')}</svg>`;
}

/** Each school's credited cells, with a marker at the fitted frontage where the cell contains a residence. */
function schoolHomeMap(scene: Scene, { placed }: ReturnType<typeof schoolReport>): string | undefined {
  if (!placed.length || !scene.homes) return;
  const cell = scene.homes.cell, cols = Math.min(4, placed.length);
  const panels = placed.map((school, i) => {
    const hall = project(scene, school.footprint);
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    const include = ([x, y]: number[]) => {
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    };
    hall.forEach(include);
    const cells: string[] = [], fronts: string[] = [];
    for (const { centre: [x, y], residence } of school.homeCells?.cells ?? []) {
      const h = cell / 2;
      const ring = project(scene, [x - h, y - h, x + h, y - h, x + h, y + h, x - h, y + h]);
      ring.forEach(include);
      cells.push(`<polygon points="${ring.join(' ')}" fill="${residence ? '#d3e5d9' : '#e4dfd6'}"/>`);
      if (residence) {
        const [[fx, fy]] = project(scene, residence.frontage);
        include([fx, fy]);
        fronts.push(`<circle cx="${fx}" cy="${fy}" r="${scene.cam.s * 3.5}" fill="#247449"/>`);
      }
    }
    const longest = school.homeCells?.streets.longest;
    if (longest) {
      const line = project(scene, longest.points);
      line.forEach(include);
      fronts.push(`<polyline points="${line.join(' ')}" fill="none" stroke="#263f80" stroke-width="${scene.cam.s * 3}"/>`);
    }
    const walk = school.homeCells?.pavement.longest;
    if (walk) {
      const line = project(scene, walk.points);
      line.forEach(include);
      fronts.push(`<polyline points="${line.join(' ')}" fill="none" stroke="#af5129" stroke-width="${scene.cam.s * 3}"><title>Pavement walk · ${Math.round(walk.metres)} m</title></polyline>`);
      if (walk.crossing) {
        const [[cx, cy]] = project(scene, [walk.crossing.x, walk.crossing.y]);
        fronts.push(`<circle cx="${cx}" cy="${cy}" r="${scene.cam.s * 3}" fill="#b44021"><title>${walk.crossing.kind} crossing</title></circle>`);
      }
    }
    const pad = 6 * scene.cam.s, x = left - pad, y = top - pad;
    const dx = i % cols * 220, dy = Math.floor(i / cols) * 185;
    const distance = longest ? `Longest street leg · ${Math.round(longest.metres)} m` : 'No measured street leg';
    return `<svg x="${dx}" y="${dy}" width="216" height="140" viewBox="${x} ${y} ${right + pad - x} ${bottom + pad - y}">${cells.join('')}${fronts.join('')}<polygon points="${hall.join(' ')}" fill="#283f60"/></svg><text x="${dx + 4}" y="${dy + 157}">School ${i + 1} · ${Math.round(school.homeCells?.withFrontage ?? 0)} / ${Math.round(school.catchment?.homes ?? 0)} homes</text><text x="${dx + 4}" y="${dy + 174}">${distance}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cols * 220} ${Math.ceil(placed.length / cols) * 185}" font-family="sans-serif" font-size="12"><title>Assigned homes in cells with a residential frontage</title><rect width="100%" height="100%" fill="white"/>${panels.join('')}</svg>`;
}
