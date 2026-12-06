/**
 * Image mode: a town laid out from an image instead of the map, so that the drawing seen from a
 * step away looks like the image. See docs/plans/image-mode.md.
 *
 * The image is read into a target (`image-read.ts`) and the ground zoned to match it
 * (`image-zones.ts`). Water, parks, woods, fields and squares take the zones' own outlines
 * (`image-water.ts`), the streets are laid out over the built zones (`image-streets.ts`), and
 * the blocks between them are cut into lots (`image-blocks.ts`), each with buildings the way its
 * zone builds, and a few landmarks (`image-buildings.ts`).
 */
import { villageRailway, type StationAttempt } from './image-rail';
import { ROCK_RATE, rockSites } from './image-rock';
import { ferryLandings } from './image-ferries';
import { Shores } from './image-harbours';
import { Airfields } from './image-airfields';
import { chimneyStacks, farmsteads, villageBarns, type FarmSurvey } from './image-works';
import { Camera } from './camera';
import { Frame, pointInRing, ringArea, type LngLat } from './geo';
import { amenitiesOf, leftOut, parkingSites, reserveSites, SITE_SIZE, type Anchor } from './image-amenities';
import { crossingsAt, schoolApproach, signalsNear } from './image-junctions';
import { blocksOf, lotRing, Occupancy, type Block, type Vary } from './image-blocks';
import { FloorplanGuides } from './image-floorplans';
import { buildingsOf, landmarks, revealMonuments, ROW_LOT_MM, type BuildContext, type FrontageLot } from './image-buildings';
import { centre, Footprints, Ground, inShape, overlapsSite } from './image-check';
import { tintKey, tintPicture } from './image-tint';
import { plotDensity } from './image-density';
import { ALLOTMENTS, cropShare, FIELDS, landOf, patchwork, treesOf } from './image-ground';
import { imageHeights } from './image-heights';
import { tune, type Prediction, type Seen } from './image-tune';
import { fitImage, toImage } from './image-fit';
import { activeMasks, BUILD_KEYS, groundValue, LAYOUT_KEYS, MaskField, masksKey, READ_KEYS, SITE_KEYS, ZONE_KEYS, type MaskKey } from './image-masks';
import { DARKEST, readImage, remapTarget, targetGrid, toneAt, type Target } from './image-read';
import { PIN_KINDS, pinReach, pinsAt, pinsKey, placePins, seedPoints, type PinKindId, type PinOutcomes, type PlacedPin, type TownSite } from './image-pins';
import { amenityFactor, homesCell, homesOf, RANKS, realisedSchoolCatchments, townSites, type Catchment, type Homes } from './image-siting';
import { cropOdds, fieldHints, SiteFit } from './image-cues';
import { streets, tramRoute, type Graph } from './image-streets';
import { chamferDistance, colourCounts, labelAt, REFERENCE, zone, type Zones } from './image-zones';
import { BUILT, LABELS, lightnessAt, materialColour } from './image-tone';
import { NONE, type Plan } from './image-plan';
import { reachHeight, streamShapes } from './render';
import { hash } from './rng';
import { corners } from './shape';
import { LOD, shows, type Rule } from './lod';
import { DEFAULT_SETTINGS, LINEWORK, type Settings } from './settings';
import { IMAGE_STYLE, STYLES, type Region, type Style, type StyleId } from './styles';
import { empty, type Shape, type Town, type Way } from './tiles';

export { plausibility } from './image-check';

/** An image, normalised on the main thread: at most 1024 px on its long side, as straight RGBA. `id` names its content. */
export type Picture = { id: string; name: string; w: number; h: number; rgba: Uint8ClampedArray };

/**
 * A nominal centre for each style. Only the latitude matters: it sets the sun, the side that gets
 * more windows and where palms grow, so they suit the style. The fictional `Frame` is built from it.
 */
export const STYLE_PLACE: Record<StyleId, LngLat> = {
  alpine: [9, 47],
  dutch: [5, 52],
  central: [10, 50],
  nordic: [15, 60],
  british: [-2, 53],
  french: [2, 47],
  mediterranean: [14, 40],
  eastern: [30, 50],
  arid: [8, 31],
  eastAsian: [135, 35],
  tropical: [100, 8],
  american: [-90, 40],
  antipodean: [150, -34],
  generic: [0, 48],
};

/** Styles that drive on the left. */
const LEFT = new Set<StyleId>(['british', 'antipodean']);

/** The settings an image-mode drawing is made with: a fictional place for the style, the image's name, and no OSM tags. */
export function drawnAs(set: Settings): Settings {
  const style = set.style === 'auto' ? IMAGE_STYLE : set.style;
  return { ...set, center: STYLE_PLACE[style], place: set.imageName || 'Image', osmTags: false };
}

/** The region an image-mode town stands in: no country, the chosen style. */
export function imageRegion(set: Settings): Region {
  const style = set.style === 'auto' ? IMAGE_STYLE : set.style;
  return { country: 'Image', code: '', style, left: LEFT.has(style) };
}

/** Everything a drawing from an image needs: the drawn-as settings, the camera, the target, the land plan and the town. */
export type Scene = { schoolCatchments: Catchment[]; farms: FarmSurvey; stationAttempts: StationAttempt[]; tintedSource?: Picture; set: Settings; cam: Camera; frame: Frame; box: [number, number, number, number]; target: Target; zones: Zones; streets: Graph; blocks: Block[]; town: Town; region: Region; style: Style; prediction?: Prediction; /** The settings masks change over parts of the picture, on the target's grid. */ masks?: MaskField; /** What became of each pin. */ pins?: PinOutcomes; /** Who lives where, and the settlements they make. */ homes?: Homes; /** The town's own sites on the picture, for the pin panel. */ sites?: TownSite[] };

/**
 * Settings the layout depends on. Colour zoning uses the Classic pens on white paper.
 * Detail, pen width, pen colours, sun, shadows and the layer switches only change how it
 * is drawn, so they never move a street.
 */
const LOOK: (keyof Settings)[] = ['imageFit', 'imageFocus', 'imageLight', 'imageContrast', 'imageColour', 'mono', 'sheet', 'landscape', 'margin', 'marginalia', 'panelCols', 'panelRows', 'panelGap'];
const ZONING: (keyof Settings)[] = [...LOOK, ...ZONE_KEYS, 'scale', 'bearing', 'tilt', 'heightScale'];
const STRUCTURE: (keyof Settings)[] = [...ZONING, 'imageRoundabouts', 'imageRoadWinding', 'imageStreetSpacing', 'imageContours', 'fabric', 'style', 'seed'];

const keyOf = (pic: Picture, set: Settings, keys: readonly (keyof Settings)[]) => JSON.stringify([pic.id, ...keys.map((k) => set[k])]);

/** Settings the sites between the streets depend on, beyond the streets themselves. */
const SITING: (keyof Settings)[] = ['imageAmenities'];

/** The last town laid out and the last target read, kept pristine: rendering writes into buildings. */
let laid: { key: string; zoneKey: string; zones: Zones; streets: Streetscape } | null = null;
let sited: { key: string; layout: Layout } | null = null;
let built: { schoolCatchments: Catchment[]; farms: FarmSurvey; key: string; town: Town; pinsMade: string[] } | null = null;
let tinted: { key: string; picture: Picture } | undefined;
let read: { key: string; target: Target } | null = null;

/** Lay out the town for a picture, reusing the last layout. The lab can request a tuned build of its own. */
export function imageScene(pic: Picture, set: Settings, note: (text: string) => void = () => {}, tuned = false): Scene {
  const drawn = drawnAs(set);
  const cam = new Camera(drawn);
  const frame = new Frame(drawn.center);
  const box = cam.region(reachHeight(drawn));
  const region = imageRegion(drawn);
  const style = STYLES[region.style];
  const reference = { ...drawn, pens: DEFAULT_SETTINGS.pens, customBackground: false };
  // Masks are drawn on the picture, so they follow it wherever the crop puts it on the sheet.
  const masks = activeMasks(drawn.imageMasks).length
    ? new MaskField(drawn.imageMasks, drawn, targetGrid(cam.rect), fitImage(cam.rect, pic.w, pic.h, drawn.imageFit, drawn.imageFocus), pic)
    : undefined;
  const pins = placePins(drawn.imagePins, cam, fitImage(cam.rect, pic.w, pic.h, drawn.imageFit, drawn.imageFocus), pic.w, pic.h);
  const tint = tintKey(drawn.imageMasks);
  if (!tint) tinted = undefined;
  else if (tinted?.key !== pic.id + tint) tinted = { key: pic.id + tint, picture: tintPicture(pic, drawn.imageMasks) };
  const readMasks = masksKey(drawn.imageMasks, READ_KEYS) + tint;
  const zonePins = pinsKey(drawn.imagePins, 'zone');
  const layoutMasks = readMasks + masksKey(drawn.imageMasks, LAYOUT_KEYS, true) + zonePins + pinsKey(drawn.imagePins, 'layout');
  const lookKey = keyOf(pic, drawn, LOOK) + readMasks;
  if (read?.key !== lookKey) {
    note('Reading the image');
    read = { key: lookKey, target: readImage(tinted?.picture ?? pic, reference, cam.rect, masks) };
  }
  const target = read.target;
  const townKey = keyOf(pic, drawn, STRUCTURE) + layoutMasks;
  if (laid?.key !== townKey) {
    const likeness = localOf(masks, cam, 'likeness');
    // Playing fields the picture plainly shows lean to park, so the streets leave them open. The
    // ground round each is the seed's own, so where there are any the seed zones the ground anew.
    const fields = fieldHints(target, cam, drawn.scale, drawn.tilt, likeness ?? (() => drawn.likeness), SITE_SIZE.football, frameVary(frame, drawn.seed));
    const zoneKey = keyOf(pic, drawn, ZONING) + readMasks + masksKey(drawn.imageMasks, ZONE_KEYS, true) + zonePins + (fields.length ? `seed ${drawn.seed}` : '');
    let zones = laid?.zones;
    if (!zones || laid?.zoneKey !== zoneKey) {
      note('Zoning the ground');
      zones = zone(target, reference, cam, [box[0] - PLAN_MARGIN, box[1] - PLAN_MARGIN, box[2] + PLAN_MARGIN, box[3] + PLAN_MARGIN], {
        likeness, neighbours: localOf(masks, cam, 'imageNeighbours'),
        townBias: localOf(masks, cam, 'imageTownBias'), water: localOf(masks, cam, 'imageWater'), districtSize: localOf(masks, cam, 'imageDistrictSize'),
      }, [...fields, ...pinsAt(pins, 'zone').map((p) => ({ ...p, label: PIN_KINDS[p.kind].zone! }))], masks?.zones);
    }
    note('Laying out streets');
    laid = { key: townKey, zoneKey, zones, streets: streetLayout(zones, target, drawn, cam, frame, box, style, note, masks, pins) };
  }
  const siteKey = townKey + keyOf(pic, drawn, SITING) + masksKey(drawn.imageMasks, SITE_KEYS) + pinsKey(drawn.imagePins, 'site');
  if (sited?.key !== siteKey) {
    note('Choosing sites');
    sited = { key: siteKey, layout: siteLayout(laid.streets, target, drawn, cam, box, style, masks, pins) };
  }
  const layout = sited.layout;
  const scene = { stationAttempts: laid.streets.stationAttempts, tintedSource: tinted?.picture, set: drawn, cam, frame, box, target: remapTarget(target, drawn), zones: laid.zones, streets: layout.streets, region, style, masks, homes: layout.context.homes };
  if (tuned) {
    const experiment = imageBuild(layout, scene.target, drawn, cam, note, true, undefined, masks, pins);
    revealMonuments(experiment.town, layout.context, pins, drawn);
    experiment.town.seeds = seedPoints(pins);
    return { ...scene, schoolCatchments: experiment.schoolCatchments, farms: experiment.farms, blocks: experiment.blocks, town: experiment.town, prediction: experiment.prediction!, pins: pinOutcomes(pins, experiment.town, layout, drawn.scale, experiment.pinsMade) };
  }
  const buildKey = siteKey + keyOf(pic, drawn, BUILD_KEYS) + masksKey(drawn.imageMasks, BUILD_KEYS) + pinsKey(drawn.imagePins, 'build');
  if (built?.key !== buildKey) {
    const { town, pinsMade, farms, schoolCatchments } = imageBuild(layout, target, { ...drawn, imageRelief: 0 }, cam, note, false, undefined, masks, pins);
    built = { key: buildKey, town, pinsMade, farms, schoolCatchments };
  }
  const town = structuredClone(built.town);
  imageHeights(town, target, cam, drawn, layout.context, masks);
  revealMonuments(town, layout.context, pins, drawn);
  town.seeds = seedPoints(pins);
  // The town's own sites, on the picture, beside the pins: those whose marks the drawing shows.
  const placed = fitImage(cam.rect, pic.w, pic.h, drawn.imageFit, drawn.imageFocus);
  const sites = townSites(town, pins, pinReach(drawn.scale), (x, y) => {
    if (cam.panelAtGround(x, y) < 0) return null;
    const [px, py] = toImage(placed, cam.sx(x, y), cam.sy(x, y, 0));
    return px < 0 || py < 0 || px > pic.w || py > pic.h ? null : [px / pic.w, py / pic.h];
  }, (kind) => {
    const mark = SITE_MARKS[kind];
    return !mark || shows(cam, mark[0], mark[1]);
  });
  return { ...scene, schoolCatchments: built.schoolCatchments, farms: built.farms, blocks: layout.blocks, town, pins: pins.length ? pinOutcomes(pins, town, layout, drawn.scale, built.pinsMade) : undefined, sites };
}

/** Where each kind of landmark pin finds what it asked for in the town. */
const PIN_FOUND: Partial<Record<PlacedPin['kind'], (town: Town, pinId: string) => [number, number][]>> = {
  worship: (t) => t.tagged.filter((g) => g.building === 'church' || g.building === 'mosque' || g.building === 'temple').map((g) => [g.x, g.y]),
  school: (t, pinId) => t.buildings.filter(b => b.school?.pinId === pinId).map(b => centre(b.shape[0].pts)),
  townhall: (t) => t.pois.filter((p) => p.cls === 'town_hall').map((p) => [p.x, p.y]),
  hospital: (t) => t.pois.filter((p) => p.cls === 'hospital').map((p) => [p.x, p.y]),
  fire: (t) => t.pois.filter((p) => p.cls === 'fire_station').map((p) => [p.x, p.y]),
};

/** What was placed for each pin, using the finished ground wherever the zoning is refined into land cover. */
function pinOutcomes(pins: readonly PlacedPin[], town: Town, layout: Layout, scale: number, builtPins: readonly string[]): PinOutcomes {
  const out: PinOutcomes = {};
  const reach = pinReach(scale);
  const placed = new Set([...layout.pinsMade, ...builtPins]);
  for (const p of pins) {
    const { zone, cover } = PIN_KINDS[p.kind];
    const found = PIN_FOUND[p.kind];
    if (zone) {
      out[p.id] = labelAt(layout.context.z, p.x, p.y) === zone && (!cover || town.cover.some(a => a.cls === cover && inShape(a.shape, p.x, p.y)));
    } else if (p.kind === 'road' || p.kind === 'rail') {
      // Cleaning the network can still drop a pinned road, so look for it where it should cross the edge.
      const want = p.kind === 'road' ? (w: Way) => w.cls === 'primary' || w.cls === 'secondary' : (w: Way) => w.kind === 'rail';
      out[p.id] = placed.has(p.id) && town.ways.some((w) => want(w) && distanceTo(w.pts, p.x, p.y) < EDGE_NEAR);
    } else out[p.id] = placed.has(p.id) && (!found || found(town, p.id).some(([x, y]) => Math.hypot(x - p.x, y - p.y) < reach));
  }
  return out;
}

/** Whether two polylines cross. */
function linesCross(a: readonly number[], b: readonly number[]): boolean {
  for (let i = 2; i < a.length; i += 2)
    for (let j = 2; j < b.length; j += 2) {
      const ax = a[i - 2], ay = a[i - 1], ex = a[i] - ax, ey = a[i + 1] - ay;
      const bx = b[j - 2], by = b[j - 1], fx = b[j] - bx, fy = b[j + 1] - by;
      const den = ex * fy - ey * fx;
      if (!den) continue;
      const t = ((bx - ax) * fy - (by - ay) * fx) / den, u = ((bx - ax) * ey - (by - ay) * ex) / den;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return true;
    }
  return false;
}

/** A pinned road or railway counts as made where it passes this close to its pin on the edge, m. */
const EDGE_NEAR = 60;

/** The distance from a point to a polyline, m. */
function distanceTo(pts: readonly number[], x: number, y: number): number {
  let best = Infinity;
  for (let k = 2; k < pts.length; k += 2) {
    const ax = pts[k - 2], ay = pts[k - 1], dx = pts[k] - ax, dy = pts[k + 1] - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + dx * t - x, ay + dy * t - y));
  }
  return best;
}

const xy = ([x, y]: [number, number]) => ({ x, y });

/** A setting at a ground position where masks set it for part of the picture. */
function localOf(masks: MaskField | undefined, cam: Camera, key: MaskKey): ((x: number, y: number) => number) | undefined {
  return masks?.varies(key) ? (x, y) => groundValue(masks, cam, key, x, y) : undefined;
}

/** The land plan reaches this far beyond the ground that can show, m, so streets run off the sheet and buildings at its edge have neighbours. */
const PLAN_MARGIN = 150;
/** Cells of the occupancy raster that keeps lots and buildings off roads, open land and each other, m, at the finest. */
const OCCUPY = 0.75;

/**
 * The town for a land plan: the zones' outlines for water, parks, woods, fields and squares;
 * streets over the built zones; and along every street, buildings the way the zone it passes
 * through has them.
 */
/** The structure of a town (§4): its ground, streets, blocks and lots with their landmarks, and what laying buildings out on them needs. */
export type Layout = { town: Town; streets: Graph; blocks: Block[]; context: BuildContext; /** Ids of pins placed while laying out the town. */ pinsMade: string[] };

/** Lay out a town's structure on a land plan: everything but the buildings and the trees tuning plants. */
export function imageLayout(zones: Zones, target: Target, set: Settings, cam: Camera, frame: Frame, box: [number, number, number, number], style: Style, note: (text: string) => void = () => {}, masks?: MaskField, pins?: PlacedPin[]): Layout {
  return siteLayout(streetLayout(zones, target, set, cam, frame, box, style, note, masks, pins), target, set, cam, box, style, masks, pins);
}

/**
 * A town's ground, streets and blocks, before any site is chosen between them. It is kept as it
 * was laid out, so sites can be chosen again (`siteLayout()`) without laying the streets out again.
 */
/** A hash per decision at a ground point, keyed as `B.key` keys it from the fictional frame, so it stays put when the view pans. */
function frameVary(frame: Frame, seed: number): Vary {
  return (x, y, salt) => hash(Math.round(frame.mx0 + x / frame.k), Math.round(frame.my0 + y / frame.k), seed, salt);
}

export type Streetscape = { stationAttempts: StationAttempt[]; town: Town; graph: Graph; blocks: Block[]; occ: Occupancy; zones: Zones; vary: Vary; /** The same variation under another seed, for what a seed pin stands on. */ reseed: (seed: number) => Vary; paths: Way[]; ways: Way[]; cores: [number, number][]; squares: number; homes: Homes; pinsMade: string[] };

/** Lay out a land plan's ground, streets and blocks, and what stands among them regardless of sites: piers, the railway, rock. */
export function streetLayout(zones: Zones, target: Target, set: Settings, cam: Camera, frame: Frame, box: [number, number, number, number], style: Style, note: (text: string) => void = () => {}, masks?: MaskField, pins?: PlacedPin[]): Streetscape {
  const town = empty();
  const vary = frameVary(frame, set.seed);

  // Ground: each kind of open land from its zones' outline, fields as a patchwork.
  const land = landOf(zones, { pins, cam }, style.id);
  town.water = land.water;
  town.waterCls = land.waterCls;
  town.plazas = land.plazas;
  const parks = land.parks;
  town.green = parks;
  town.wood = land.wood;
  // Crops by the style's shares, orchards ringing the villages, and where the picture asks for them.
  const townDistance = Float32Array.from(zones.label, (l) => (RESIDENTIAL.has(LABELS[l]) ? 0 : Infinity));
  chamferDistance(townDistance, zones.W, zones.H);
  const nearTown = (x: number, y: number) => {
    const i = Math.floor((x - zones.x0) / zones.cell), j = Math.floor((y - zones.y0) / zones.cell);
    return i >= 0 && j >= 0 && i < zones.W && j < zones.H && townDistance[j * zones.W + i] * zones.cell <= ORCHARD_RING;
  };
  const crops = { share: cropShare(style.id), nearTown, look: cropOdds(target, cam, set.scale, set.tilt, localOf(masks, cam, 'likeness') ?? (() => set.likeness)) };
  const fields = patchwork(land.fields, FIELDS, vary, { pins, cam }, crops);
  const allots = patchwork(land.allotments, ALLOTMENTS, vary);
  town.cover = [...land.cover, ...fields.cover, ...allots.cover];

  // Streets, paths and streams.
  const st = streets(zones, target, cam, {
    likeness: set.likeness, imageContours: set.imageContours, imageStreetSpacing: set.imageStreetSpacing,
    fabric: set.fabric, seed: set.seed, style: style.id, vary, roundabouts: set.imageRoundabouts, winding: set.imageRoadWinding,
    spacingAt: localOf(masks, cam, 'imageStreetSpacing'), fabricAt: localOf(masks, cam, 'fabric'),
    likenessAt: localOf(masks, cam, 'likeness'), roundaboutsAt: localOf(masks, cam, 'imageRoundabouts'),
    contours: masks?.field('imageContours') ?? undefined,
    pins: pinsAt(pins, 'layout'), reach: pinReach(set.scale),
  }, parks, land.water);
  town.controls = st.controls;
  // Roundabout islands: nothing is laid on them, and the renderer plants them.
  const islands: Shape[] = st.roundabouts.map((o) => [{ pts: o.pts.slice(0, -2), seam: new Uint8Array(o.pts.length / 2 - 1) }]);
  town.ways = [...st.ways, ...st.paths, ...fields.tracks, ...allots.tracks];
  const tram = tramRoute(st.ways, st.cores);
  if (tram) town.ways.push(tram);
  town.plazas.push(...st.circles);
  town.streams = st.streams;
  town.landuse = land.landuse;

  // Blocks and their lots, kept off roads, paths, water, parks, woods and squares.
  const occ = new Occupancy(zones.x0, zones.y0, Math.max(OCCUPY, zones.cell / 4), zones.W * zones.cell, zones.H * zones.cell);
  for (const w of st.ways) occ.way(w);
  for (const w of [...st.paths, ...fields.tracks, ...allots.tracks]) occ.way({ ...w, width: 1.5 }, 0.5);
  const streams = streamShapes(town.streams);
  for (const s of [...town.water, ...streams, ...parks, ...town.wood, ...town.plazas, ...islands]) occ.fill(s.map((r) => r.pts));
  const pinsMade = [...st.pinsMade];
  const ferryPins = pinsAt(pins, 'layout').filter((p) => p.kind === 'ferry');
  const landings = ferryLandings(town, cam, occ, vary, ferryPins.length ? { pins: ferryPins, reach: pinReach(set.scale), made: pinsMade } : undefined);
  town.ways.push(...landings);
  const mmPerMetre = 1000 / set.scale;
  note('Cutting blocks into lots');
  const blocks = blocksOf(st.graph, zones, vary, ROW_LOT_MM / mmPerMetre).filter((b) => !st.roundabouts.some((o) => pointInRing(...centre(b.face), o.pts)));
  const squares = town.plazas.length - st.circles.length;
  const homes = homesOf(zones, st.cores, (x, y) => cam.panelAtGround(x, y) >= 0);
  const paths = [...st.paths, ...landings];
  // Compare rail alignments against the homes that would stand here without a railway.
  // Only draw up those footprints if the station search has a usable street frontage.
  const context = (): BuildContext => ({ cam, target, z: zones, set, style, box, vary, reseed: (seed) => frameVary(frame, seed), occ: occ.clone(), ground: new Ground(town), laid: new Footprints(),
    plazas: town.plazas.slice(0, squares), parks, paths, ways: st.ways, cores: st.cores, mmPerMetre, pins, homes });
  const housing = () => buildingsOf(blocks, context()).buildings;
  // A station pin takes the village line's one station; where none has room, the town lays its own.
  // Rail pins set where the line leaves the sheet, whichever station it serves. The line can't
  // cross a street tram, so a pinned one is laid with the town's own tram set aside, and the
  // tram comes back only where the line keeps clear of it.
  const railPins = pinsAt(pins, 'layout').filter((p) => p.kind === 'rail');
  const ends = railPins.length ? { pins: railPins, made: pinsMade } : undefined;
  const tramStreets = ends && tram ? town.ways.filter((w) => w.streetTram && w !== tram) : [];
  if (ends && tram) {
    town.ways.splice(town.ways.indexOf(tram), 1);
    for (const w of tramStreets) w.streetTram = false;
  }
  const stationAttempts: StationAttempt[] = [];
  for (const p of pinsAt(pins, 'layout')) {
    if (p.kind !== 'station') continue;
    const station = villageRailway(town, st.cores, zones, cam, target, occ, streams, vary, housing, { ...p, reach: pinReach(set.scale) }, ends);
    stationAttempts.push(station);
    if (station.status === 'placed') {
      pinsMade.push(p.id);
      break;
    }
  }
  if (stationAttempts.at(-1)?.status !== 'placed')
    stationAttempts.push(villageRailway(town, st.cores, zones, cam, target, occ, streams, vary, housing, undefined, ends));
  if (ends && tram && !town.ways.some((w) => w.kind === 'rail' && linesCross(w.pts, tram.pts))) {
    town.ways.push(tram);
    for (const w of tramStreets) w.streetTram = true;
  }
  pinsMade.push(...rockSites(town, land.cover.filter(a => a.cls === 'meadow'), cam, target, new Ground(town), occ, vary, pins, ROCK_RATE[style.id] ?? 1, pinReach(set.scale)));
  return { stationAttempts, town, graph: st.graph, blocks, occ, zones, vary, reseed: (seed) => frameVary(frame, seed), paths, ways: st.ways, cores: st.cores, squares, homes, pinsMade };
}

/**
 * Choose the sites between the streets: car parks, then landmarks, pinned and the town's own.
 * The streetscape is left as it was, so sites can be chosen again on it.
 */
export function siteLayout(s: Streetscape, target: Target, set: Settings, cam: Camera, box: [number, number, number, number], style: Style, masks?: MaskField, pins?: PlacedPin[]): Layout {
  const town = structuredClone(s.town);
  const blocks = structuredClone(s.blocks);
  const occ = s.occ.clone();
  const local = localOf(masks, cam, 'imageAmenities');
  const everywhere = amenityFactor(set.imageAmenities);
  const amenity = local ? (x: number, y: number) => amenityFactor(local(x, y)) : () => everywhere;
  const likeness = localOf(masks, cam, 'likeness') ?? (() => set.likeness);
  const fit = new SiteFit(target, cam, s.zones, set.scale, set.tilt, likeness);
  // Harbours first, as they take the shore: the pinned ones, then the town's own, which lean to
  // where the picture is dark enough for their jetties and boats, as far as Likeness lets it count.
  const shores = new Shores(town, cam);
  const harbours = pinsAt(pins, 'site').filter((p) => p.kind === 'harbour' && shores.at(p.x, p.y, pinReach(set.scale), occ, s.vary)).map((p) => p.id);
  shores.own(s.homes, style.id, amenity, occ, s.vary, (x, y) => {
    const t = toneAt(target, cam.sx(x, y), cam.sy(x, y, 0));
    return t === null ? 0 : fit.weight(x, y) * (0.5 - t);
  });
  // Airfields next, on the open ground they need: pinned, then the town's own, on paler ground.
  const airfields = new Airfields(town, cam, s.zones, target);
  const fields = pinsAt(pins, 'site').filter((p) => p.kind === 'airfield' && airfields.pinned(p.x, p.y, pinReach(set.scale), occ, s.vary, style.id, p.id)).map((p) => p.id);
  airfields.own(s.homes, style.id, amenity, occ, s.vary, (x, y) => {
    const t = toneAt(target, cam.sx(x, y), cam.sy(x, y, 0));
    return t === null ? 0 : fit.weight(x, y) * (t - 0.5);
  });
  const carParks = parkingSites(town, s.zones, occ, s.vary, pins?.length ? { pins, reach: pinReach(set.scale), cam } : undefined, amenity);
  const context: BuildContext = {
    cam, target, z: s.zones, set, style, box, vary: s.vary, reseed: s.reseed, occ, ground: new Ground(town), laid: new Footprints(), plazas: town.plazas.slice(0, s.squares),
    parks: town.green, paths: s.paths, ways: s.ways, cores: s.cores, mmPerMetre: 1000 / set.scale, pins, homes: s.homes, schoolCatchments: [], amenity, fit, graph: s.graph,
  };
  const monuments = landmarks(blocks, context, town);
  // Car parks beside the places people drive to, now that they stand.
  const anchors: Anchor[] = [];
  const more = style.id === 'american' || style.id === 'antipodean' ? 1.5 : 1;
  const WANT: Record<string, number> = { townhall: 1, town_hall: 1, hospital: 1, school: 0.6, church: 0.3, mosque: 0.3, temple: 0.3 };
  const avoid = new Footprints();
  for (const b of blocks) for (const l of b.lots) if (l.use) {
    avoid.add(lotRing(l));
    anchors.push({ ...xy(centre(lotRing(l))), want: WANT[l.use] * more });
  }
  for (const b of town.buildings) avoid.add(b.shape[0].pts);
  for (const p of town.pois) if (WANT[p.cls]) anchors.push({ x: p.x, y: p.y, want: WANT[p.cls] * more });
  // A car park is likelier where its ink and look suit the picture, as far as Likeness lets the picture count.
  for (const a of anchors) a.want *= Math.max(0, 1 + fit.weight(a.x, a.y) * fit.fit('parking', corners({ cx: a.x, cy: a.y, ux: 1, uy: 0, L: 40, w: 30 })));
  for (const t of town.tagged) if (t.building && t.building !== 'civic' && WANT[t.building]) anchors.push({ x: t.x, y: t.y, want: WANT[t.building] * more });
  parkingSites(town, s.zones, occ, s.vary, { pins: [], reach: pinReach(set.scale), cam }, amenity, { list: anchors, avoid });
  context.ground = new Ground(town);
  return { town, streets: s.graph, blocks, context, pinsMade: [...s.pinsMade, ...harbours, ...fields, ...carParks, ...monuments] };
}

/**
 * Put up a town's buildings on its structure and plant its trees, leaving the structure as it was.
 * With `tuned`, the lots are first tuned to the target (§14), refined against how the drawing came
 * out when `seenBefore` says so (§14.3). Tuning gains no likeness yet (see the plan's notes from
 * M5), so drawings are built untuned.
 */
export function imageBuild(layout: Layout, target: Target, set: Settings, cam: Camera, note: (text: string) => void = () => {}, tuned = false, seenBefore?: Seen, masks?: MaskField, pins?: PlacedPin[]): { town: Town; blocks: Block[]; prediction: Prediction | null; pinsMade: string[]; farms: FarmSurvey; schoolCatchments: Catchment[] } {
  // Buildings add land use, and rendering can put roundabout islands in the parks.
  const town: Town = { ...layout.town, green: [...layout.town.green], landuse: [...layout.town.landuse], pois: [...layout.town.pois] };
  const blocks = structuredClone(layout.blocks);
  const density = plotDensity(target, cam, set, localOf(masks, cam, 'buildingDensity'), localOf(masks, cam, 'imageDensity'));
  const floorplans = masks?.varies('imageFloorplans') ? masks : undefined;
  const guides = floorplans
    ? floorplans.peak('imageFloorplans') > 0 ? new FloorplanGuides(target, cam, (sx, sy) => floorplans.at('imageFloorplans', sx, sy)) : undefined
    : set.imageFloorplans > 0 ? new FloorplanGuides(target, cam, set.imageFloorplans) : undefined;
  const ctx: BuildContext = { ...layout.context, set, density, guides, pins: pins ?? layout.context.pins, occ: layout.context.occ.clone(), laid: new Footprints(), placed: new Set(layout.pinsMade) };
  const sites = reserveSites(town, ctx, blocks);
  // Courtyard infill, deeper houses and garden pools also leave the keep's footprint free.
  const keeps = layout.town.buildings.filter(b => b.castlePin || b.keep).map(b => b.shape[0].pts);
  if (town.landuse.some(a => a.sitePin || a.reserved) || keeps.length) {
    ctx.ground = new Ground(town, keeps);
    for (const a of town.landuse) if (a.sitePin || a.reserved) ctx.occ.fill([a.shape[0].pts]);
  }
  let prediction: Prediction | null = null;
  let tunedFronts: Map<number, FrontageLot> | undefined;
  if (tuned) {
    // The streets take only ground left free by the block lots. Find the exact plots first so
    // the predictor changes real rows; the final placement checks every changed footprint again.
    const fronts: FrontageLot[] = [];
    buildingsOf(blocks, { ...ctx, occ: ctx.occ.clone(), laid: new Footprints() }, { record: fronts });
    note('Tuning to the image');
    prediction = tune(blocks, layout.context.z, target, cam, set, layout.context.box, { seenBefore, frontages: fronts });
    tunedFronts = new Map(fronts.map((l) => [l.index, l]));
  }
  note('Putting up buildings');
  const built = buildingsOf(blocks, ctx, tunedFronts ? { tuned: tunedFronts } : undefined);
  town.buildings = [...built.buildings, ...layout.town.buildings];
  town.tagged = [...built.tagged, ...layout.town.tagged];
  town.pois = [...built.pois, ...town.pois];
  for (const b of layout.town.buildings) ctx.laid.add(b.shape[0].pts);
  for (const a of town.landuse) if (a.cls === 'railway') ctx.laid.add(a.shape[0].pts);
  town.pools = built.pools;
  town.landuse.push(...built.landuse);
  villageBarns(town, ctx);
  const farms = farmsteads(town, ctx);
  const works = [...farms.placed.flatMap(f => f.pinId === null ? [] : [f.pinId]), ...chimneyStacks(town, ctx)];
  // Trees round churchyards and cemeteries, pinned or the town's own, before the sites set aside for them count as built on.
  const yards = treesOf([], [...built.landuse, ...town.landuse.filter((a) => a.reserved || a.sitePin)].filter((a) => a.cls === 'cemetery'), ctx.laid, ctx.ground, ctx.vary);
  const pinsMade = [...built.pinsMade ?? [], ...amenitiesOf(town, ctx, sites), ...works];
  // Crossing requests from school approaches, bus stops and park gates, and lights near fire stations and hospitals, on a copy of the street plan's.
  if (town.controls) {
    const amount = ctx.amenity ?? (() => 1);
    const wanted = (x: number, y: number) => !leftOut(ctx.vary(x, y, 14221), amount(x, y));
    const onSheet = (x: number, y: number) => cam.panelAtGround(x, y) >= 0;
    const blocked = (line: number[]) => ctx.laid.touches(line) || ctx.ground.crossesStream(line) || town.water.some(shape => overlapsSite(shape, line));
    const crossings = [...town.controls.crossings];
    const schoolFootways = new Set<number[]>();
    const schoolApproaches = town.buildings.flatMap(b => {
      if (!b.school) return [];
      if (b.school.host === 'street' && b.school.footway) schoolFootways.add(b.school.footway);
      const approach = schoolApproach(b, town.ways, crossings, wanted, onSheet, blocked);
      if (approach.outcome === 'added') {
        const [x, y] = approach.streetPoint!;
        crossings.push({ x, y, kind: 'zebra', requestedAt: approach.from! });
      }
      return [approach];
    });
    // Park gates: where a path through a park ends, if a street passes there (`crossingsAt()` looks for one).
    const gates: [number, number, number][] = [];
    for (const w of town.ways) {
      if (w.kind !== 'path' || w.cls !== 'footway' || schoolFootways.has(w.pts) || w.pts.length < 4) continue;
      const n = w.pts.length;
      if (Math.hypot(w.pts[0] - w.pts[n - 2], w.pts[1] - w.pts[n - 1]) < 1) continue;
      gates.push([w.pts[0], w.pts[1], GATE_REACH], [w.pts[n - 2], w.pts[n - 1], GATE_REACH]);
    }
    const wants: [number, number, number?][] = [...town.pois.filter((p) => p.cls === 'bus').map((p): [number, number] => [p.x, p.y]), ...gates].filter(([x, y]) => wanted(x, y));
    const places = town.pois.filter((p) => p.cls === 'fire_station' || p.cls === 'hospital').map((p): [number, number] => [p.x, p.y]).filter(([x, y]) => wanted(x, y));
    town.controls = {
      ...town.controls,
      signals: signalsNear(layout.streets, town.controls.signals, places),
      schoolApproaches,
      crossings: crossingsAt(town.ways, crossings, wants, onSheet),
    };
  }
  note('Planting trees');
  town.trees = [...treesOf(blocks, [], ctx.laid, ctx.ground, ctx.vary), ...yards];
  town.density = { built: [], shops: [] };
  for (const p of town.pois) if (p.cls === 'shop') town.density.shops.push(p.x, p.y);
  for (const b of town.buildings) {
    if (b.context) continue;
    const p = b.shape[0].pts;
    const [cx, cy] = centre(p);
    town.density.built.push(cx, cy, Math.abs(ringArea(p)));
  }
  town.nearby = { landuse: town.landuse, pois: town.pois, numbers: [], helipads: [], ways: town.ways };
  // Drawings shape heights afterwards, on a copy, with the masks' own strengths.
  imageHeights(town, target, cam, set, ctx, set.imageRelief > 0 ? masks : undefined);
  const schoolCatchments = ctx.homes ? realisedSchoolCatchments(ctx.homes, ctx.schoolCatchments ?? [], town.buildings) : [];
  return { town, blocks, prediction, pinsMade, farms, schoolCatchments };
}

/**
 * The marks small kinds of the town's own sites make: the level-of-detail rule the renderer draws
 * each by, and its size where it isn't the rule's own. Buildings and grounds show at any scale.
 */
const SITE_MARKS: Partial<Record<PinKindId, [Rule, number?]>> = {
  shop: [LOD.shopfront], bus: [LOD.busStop], playground: [LOD.playground], fountain: [LOD.fountain, 6.8], statue: [LOD.fountain, 5.95],
  football: [LOD.pitch, 58], tennis: [LOD.pitch, 26], basketball: [LOD.pitch, 30], track: [LOD.pitch, 90], fuel: [LOD.fuel], chimney: [LOD.stack],
};

/** Land a village or town lives on, and how far out from it orchards ring it, m. */
const RESIDENTIAL = new Set(['suburb', 'rows', 'old', 'blocks']);
const ORCHARD_RING = 300;

/** How far a park path's end may be from a street for a crossing at its gate, m. */
const GATE_REACH = 12;

/** Side of a cell of the Plan view, mm, coarsened on a large wall to keep it under `PLAN_MOST` cells. */
const PLAN_CELL = 1;
const PLAN_MOST = 1_500_000;

/**
 * The Plan view of a scene (`image-plan.ts`): over the drawing area, the zone under each cell, how
 * light the picture asks it to be and how light that zone draws there, and the settlement it lies
 * in. Each zone's lightness is its material through the pens zoning compares it with (the default
 * pens when colour counts, black when only tone does), on the scale the picture's tone uses.
 */
export function planOf(scene: Pick<Scene, 'zones' | 'target' | 'cam' | 'set' | 'homes'>): Plan {
  const { zones: z, target: t, cam, set, homes } = scene;
  const [rx0, ry0, rx1, ry1] = cam.rect;
  const cell = Math.max(PLAN_CELL, Math.sqrt(((rx1 - rx0) * (ry1 - ry0)) / PLAN_MOST));
  const W = Math.max(1, Math.ceil((rx1 - rx0) / cell)), H = Math.max(1, Math.ceil((ry1 - ry0) / cell));
  const n = W * H;
  const label = new Uint8Array(n).fill(NONE), level = new Uint8Array(n), warmth = new Uint8Array(n);
  const tone = new Uint8Array(n).fill(NONE), ink = new Uint8Array(n).fill(NONE);
  const settlement = new Int32Array(n).fill(-1);
  const count = LABELS.map(() => 0);
  let total = 0;
  const seen = colourCounts(set) ? { ...set, pens: DEFAULT_SETTINGS.pens, customBackground: false } : { ...set, ...REFERENCE };
  const dark = lightnessAt('#ffffff', seen.pens[LINEWORK], DARKEST);
  const inks = new Map<number, number>();
  const inkOf = (l: number, v: number, w: number) => {
    const key = (l * 21 + Math.round(v * 20)) * 21 + Math.round(w * 20);
    let k = inks.get(key);
    if (k === undefined) {
      k = Math.round(Math.max(0, Math.min(1, (materialColour(LABELS[l], v, w, seen)[0] - dark) / (1 - dark))) * 254);
      inks.set(key, k);
    }
    return k;
  };
  const built = LABELS.map((l) => BUILT.has(l));
  const several = cam.panels.length > 1;
  for (let j = 0; j < H; j++) {
    const sy = ry0 + (j + 0.5) * cell;
    const tj = Math.max(0, Math.min(t.H - 1, Math.floor((sy - t.y0) / t.cell)));
    for (let i = 0; i < W; i++) {
      const sx = rx0 + (i + 0.5) * cell;
      if (several && !cam.panels.some(([l, top, r, b]) => sx >= l && sx <= r && sy >= top && sy <= b)) continue;
      const [x, y] = cam.ground(sx, sy);
      const zi = Math.floor((x - z.x0) / z.cell), zj = Math.floor((y - z.y0) / z.cell);
      if (zi < 0 || zj < 0 || zi >= z.W || zj >= z.H) continue;
      const c = j * W + i, k = zj * z.W + zi, l = z.label[k];
      label[c] = l;
      level[c] = Math.round(z.level[k] * 255);
      warmth[c] = built[l] ? Math.round(z.warmth[k] * 255) : 0;
      ink[c] = inkOf(l, z.level[k], built[l] ? z.warmth[k] : 1);
      const tc = tj * t.W + Math.max(0, Math.min(t.W - 1, Math.floor((sx - t.x0) / t.cell)));
      if (t.weight[tc] > 0) tone[c] = Math.round(Math.max(0, Math.min(1, t.tone[tc])) * 254);
      const h = homes ? homesCell(homes, x, y) : -1;
      if (h >= 0) settlement[c] = homes!.settlement[h];
      count[l]++;
      total++;
    }
  }
  const settlements = (homes?.settlements ?? []).map((s) => ({
    rank: RANKS[s.rank], level: s.rank, homes: Math.round(s.homes), jobs: Math.round(s.jobs), open: s.open, x: cam.sx(s.core[0], s.core[1]), y: cam.sy(s.core[0], s.core[1], 0),
  }));
  return { x0: rx0, y0: ry0, cell, W, H, labels: [...LABELS], label, level, warmth, tone, ink, settlement, settlements, shares: count.map((v) => (total ? v / total : 0)) };
}

/** A town laid out and built in one go, untuned unless asked: for calibration and tests. */
export function imageTown(zones: Zones, target: Target, set: Settings, cam: Camera, frame: Frame, box: [number, number, number, number], style: Style, note: (text: string) => void = () => {}, tuned = false): { town: Town; streets: Graph; blocks: Block[] } {
  const layout = imageLayout(zones, target, set, cam, frame, box, style, note);
  const { town, blocks } = imageBuild(layout, target, set, cam, note, tuned);
  return { town, streets: layout.streets, blocks };
}
