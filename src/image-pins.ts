/**
 * Pins in image mode: things from the catalogue placed by hand on the picture, which the town is
 * then laid out round. A pinned church takes the lot nearest its pin, a pinned park the ground
 * under its circle, a pinned roundabout the junction nearest it. Each is firm where the town can
 * give it room and is left out where it can't, and the drawing reports which.
 *
 * Pins are kept in fractions of the picture's width and height, as masks are, so they stay on the
 * same part of the picture when the crop moves. This module draws nothing: the interface uses it
 * too, to show and drag the pins over the preview.
 */
import type { Camera } from './camera';
import { toImage, toSheet, type Placed } from './image-fit';
import type { Label } from './image-tone';

/**
 * The stage of laying out a pin steers, which decides what is redone when it moves: the land plan
 * (`zone`), the streets (`layout`), the sites chosen between them (`site`), or the buildings (`build`).
 */
export type PinStage = 'zone' | 'layout' | 'site' | 'build';

/** What a kind of pin makes, the catalogue entry it stands for, and the stage that makes it. */
export type PinKind = {
  label: string;
  /** The catalogue entry this kind places, so the catalogue can offer it and count it. A seed pin places nothing of its own and has none. */
  entry?: string;
  stage: PinStage;
  /** Ground kinds: the zone label the ground under the circle takes. */
  zone?: Label;
  /** The land cover that must remain at the centre after the zone is divided into parcels and fringes. */
  cover?: 'beach' | 'meadow' | 'wetland' | 'scrub' | 'rock' | 'orchard' | 'vineyard';
  /** A selected ground pin where a new pin of this kind starts. */
  host?: 'park' | 'meadow' | 'square' | 'sand';
  /** Kinds that mark where a route crosses the edge of the drawing: the pin keeps to the edge nearest it. */
  edge?: true;
  /** What the panel says it does. */
  note: string;
  /** Where to move a point pin that could not find a site. */
  hint?: string;
};

/** The kinds of pin. */
export type PinKindId = keyof typeof kinds;

const CROP_HINT = 'Try a larger circle or a different field. When two crops claim the same parcel, the later pin chooses its crop.';

const kinds = {
  circus: { label: 'Circus', entry: 'circus', stage: 'build', host: 'park', note: 'A twin-peaked big top with sewn canvas panels and pennants.', hint: 'Try a park or an open plot with room between paths and streets.' },
  windmill: { label: 'Windmill', entry: 'windmill', stage: 'build', host: 'park', note: 'A tapered tower mill with a pointed cap and four lattice sails.', hint: 'Try a park or an open plot with room between paths and streets.' },
  ferrisWheel: { label: 'Ferris wheel', entry: 'ferrisWheel', stage: 'build', host: 'park', note: 'A spoked observation wheel with hanging gondolas on two trestles.', hint: 'Try a park or an open plot with room between paths and streets.' },
  bandstand: { label: 'Bandstand', entry: 'bandstand', stage: 'build', host: 'park', note: 'An octagonal park bandstand with an open colonnade and a bell-shaped roof.', hint: 'Try a park or an open plot with room between paths and streets.' },
  balloon: { label: 'Tethered hot-air balloon', entry: 'balloon', stage: 'build', host: 'park', note: 'A ribbed balloon above its wicker basket, tied down to a winch cart and ground pegs.', hint: 'Try a park or an open plot with room for the tethers.' },
  dinosaur: { label: 'Dinosaur skeleton', entry: 'dinosaur', stage: 'build', host: 'park', note: 'A long-necked sauropod on museum mounts, with an open rib cage and a sweeping tail.', hint: 'Try a park or a long open plot between streets.' },
  watermill: { label: 'Riverside watermill', entry: 'watermill', stage: 'build', note: 'A gabled millhouse on the bank with its paddle wheel turning in the water.', hint: 'Try a stream bank or the edge of open water with clear ground alongside.' },
  hedgeMaze: { label: 'Hedge maze', entry: 'hedgeMaze', stage: 'build', host: 'park', note: 'Clipped hedges enclose a winding path from the entrance to a sundial. The drawing seed sets the route.', hint: 'Try a park or a broad clear patch between paths.' },
  shipwreck: { label: 'Shipwreck', entry: 'shipwreck', stage: 'build', host: 'sand', note: 'A listing timber hull with exposed ribs, a splintered mast and a torn sail.', hint: 'Try the edge of open water or a stretch of sandy beach.' },
  castle: { label: 'Castle keep', entry: 'castles', stage: 'site', note: 'A freestanding keep with battlements on a dry plot.', hint: 'Try open ground beside a street, path or park.' },
  fountain: { label: 'Fountain', entry: 'fountains', stage: 'site', host: 'square', note: 'A tiered cascade or a crown of water jets. Select a square pin to place it there, or let the seed choose a compact paved surround or bare ground.', hint: 'Try a square or open ground beside a path, street or park.' },
  statue: { label: 'Statue', entry: 'fountains', stage: 'site', host: 'square', note: 'A winged figure or a standard bearer on a stepped plinth. It can stand on the selected square, on a small paved surround or directly on the ground.', hint: 'Try a square or open ground beside a path, street or park.' },
  parking: { label: 'Car park', entry: 'parking', stage: 'site', note: 'An off-street car park with a marked row of bays and an access aisle.', hint: 'Try a street with enough dry ground alongside for the bays.' },
  cemetery: { label: 'Cemetery', entry: 'cemeteries', stage: 'build', note: 'A burial ground with rows of headstones on a clear plot.', hint: 'Try open ground between streets.' },
  worship: { label: 'Place of worship', entry: 'kind-worship', stage: 'site', note: 'A church, mosque or temple, as the style has it, on the lot nearest the pin, or on a site of its own beside the nearest street, with a churchyard where there is room.' },
  townhall: { label: 'Town hall', entry: 'town-hall-flags', stage: 'site', note: 'The town hall, flag and all, on a site of its own beside the street nearest the pin. It takes the place of the one the town would put on its largest square.' },
  school: { label: 'School', entry: 'kind-civic', stage: 'site', note: 'A school hall on the lot nearest the pin, or on a site of its own beside the nearest street, with a pitch in the park beside it if there is one.' },
  hospital: { label: 'Hospital', entry: 'hospital-helipads', stage: 'site', note: 'A broad, flat-roofed hospital block on the lot nearest the pin, or on a site of its own beside the nearest street, with a helipad on the roof and an ambulance outside.' },
  fire: { label: 'Fire station', entry: 'emergency', stage: 'site', note: 'A fire station with an apron for its engines, on a site of its own beside the nearest main street, or else in the nearest building of the right size.', hint: 'Try a street with room beside it for the station and its apron.' },
  roundabout: { label: 'Roundabout', entry: 'roundabouts', stage: 'layout', note: 'The junction nearest the pin becomes a roundabout, if it has the room.', hint: 'Try a junction with long, well-spaced approaches.' },
  signals: { label: 'Traffic lights', entry: 'street-markings', stage: 'layout', note: 'Traffic lights and stop lines on the approaches to a nearby junction.', hint: 'Move the pin towards a junction where three or more streets meet.' },
  crossing: { label: 'Pedestrian crossing', entry: 'street-markings', stage: 'layout', note: 'A marked crossing on a nearby street, clear of the junction itself.', hint: 'Try a street with room for a crossing beyond a junction or along a longer block.' },
  shop: { label: 'Shop front', entry: 'shop-fronts', stage: 'build', note: 'A ground-floor shop facing the street.', hint: 'Try a street lined with houses or flats.' },
  bus: { label: 'Bus shelter', entry: 'bus-stops', stage: 'build', note: 'A bus stop with a shelter at the kerb.', hint: 'Try a street with an open verge.' },
  fuel: { label: 'Petrol station', entry: 'fuel', stage: 'build', note: 'A filling station beside a street, with a canopy over the pumps.', hint: 'Try a street with room beside it for a forecourt.' },
  campsite: { label: 'Campsite', entry: 'campsites', stage: 'build', host: 'meadow', note: 'Camping pitches on open meadow. Select a meadow pin first to put the campsite there.', hint: 'Move the pin to open meadow, or place a meadow pin and add the campsite there.' },
  playground: { label: 'Playground', entry: 'playgrounds', stage: 'build', host: 'park', note: 'A swing and slide in a park or on a small plot nearby.', hint: 'Try a clear patch of dry land.' },
  football: { label: 'Football pitch', entry: 'pitches', stage: 'build', host: 'park', note: 'A neighbourhood football pitch with a centre circle, penalty areas and goals. A smaller pitch fits where space is tight. Select a park pin first to put the pitch there.', hint: 'Try a park or open plot with room for at least a 42 × 28 m pitch.' },
  tennis: { label: 'Tennis court', entry: 'pitches', stage: 'build', host: 'park', note: 'A marked tennis court with a net. Select a park pin first to put the court there.', hint: 'Try dry ground with room for a 26 × 14 m court between streets.' },
  basketball: { label: 'Basketball court', entry: 'pitches', stage: 'build', host: 'park', note: 'A marked basketball court with hoops. Select a park pin first to put the court there.', hint: 'Try dry ground with room for a 30 × 17 m court between streets.' },
  track: { label: 'Running track', entry: 'pitches', stage: 'build', host: 'park', note: 'An oval running track in a park or on a large open plot.', hint: 'Try a broad stretch of dry land with room for the 90 × 44 m track.' },
  ferry: { label: 'Ferry', entry: 'ferries', stage: 'layout', note: 'A ferry across the water nearest the pin, between piers on facing banks, each reached from a street.', hint: 'Try a lake or river 120 to 900 m across, with streets coming down to both banks.' },
  airfield: { label: 'Airfield', entry: 'airfields', stage: 'site', note: 'A runway on open farmland or meadow near the pin, with a taxiway to an apron of light aircraft, hangars behind it and a road from the nearest street. A short strip may be a gliding site.', hint: 'Try a broad stretch of open fields or meadow clear of the town, with a street within reach.' },
  road: { label: 'Road in or out', entry: 'roads', stage: 'layout', edge: true, note: 'Where a main road crosses the edge of the drawing. Two road pins make one road between them; a third and fourth make another. A pin left over sends its road across to the far side. Pinned roads take the place of the ones the town would lay.', hint: 'Try another stretch of the edge, clear of open water.' },
  rail: { label: 'Railway in or out', entry: 'railways', stage: 'layout', edge: true, note: 'Where the village line crosses the edge of the drawing. With two, the line runs through its station from one to the other.', hint: 'Try a stretch of the edge the line can reach from the town over open land, or move the station pin.' },
  station: { label: 'Railway station', entry: 'platforms', stage: 'layout', note: 'The village line’s station, with its building and covered platform, beside the street nearest the pin. It takes the place of the one the town would choose.', hint: 'Try a street in town with open land behind it for the line to run through.' },
  harbour: { label: 'Harbour', entry: 'moorings', stage: 'site', note: 'Jetties out into the water from the shore nearest the pin, reached from a street, with boats moored all along the water’s edge.', hint: 'Try a shore of a lake, river or sea that a street comes near.' },
  chimney: { label: 'Factory chimney', entry: 'stacks', stage: 'build', note: 'A tall banded chimney stack at the end of the nearest large works hall.', hint: 'Try a works district with large halls.' },
  quarry: { label: 'Quarry', entry: 'quarries', stage: 'layout', host: 'meadow', note: 'A pit with terraced rock faces cut into open meadow beside the nearest road or farm track. Select a meadow pin first to cut the quarry there.', hint: 'Move the pin to open meadow beside a road or track, or place a meadow pin and add the quarry there.' },
  farm: { label: 'Farm', entry: 'farmyards', stage: 'build', note: 'A gabled barn in its yard among the fields, beside the nearest road or farm track, often with a silo and a tractor.', hint: 'Try farmland or meadow beside a road or track, clear of the town.' },
  pool: { label: 'Swimming pool', entry: 'pools', stage: 'build', host: 'park', note: 'A 25 m outdoor swimming pool with an outlined rim and water hatching. Select a park pin first to put the pool there.', hint: 'Try dry land with room for the 25 × 12.5 m pool between paths or streets.' },
  park: { label: 'Park', entry: 'parks', stage: 'zone', zone: 'park', note: 'The ground under the circle becomes park, following the picture’s edges.' },
  wood: { label: 'Wood', entry: 'woods', stage: 'zone', zone: 'wood', note: 'The ground under the circle becomes woodland.' },
  water: { label: 'Pond or lake', entry: 'waves', stage: 'zone', zone: 'water', note: 'The ground under the circle becomes open water, with a shore round it.' },
  square: { label: 'Square', entry: 'plazas', stage: 'zone', zone: 'plaza', note: 'The ground under the circle becomes a paved square, which can then draw a church and the town hall beside it.' },
  field: { label: 'Fields', entry: 'fields', stage: 'zone', zone: 'field', note: 'The ground under the circle becomes farmland, cut into a patchwork of fields.' },
  orchard: { label: 'Orchard', entry: 'orchards', stage: 'zone', zone: 'field', cover: 'orchard', note: 'The farm parcels under the circle grow rows of fruit trees. At smaller scales the rows show as dots.', hint: CROP_HINT },
  vineyard: { label: 'Vineyard', entry: 'vineyards', stage: 'zone', zone: 'field', cover: 'vineyard', note: 'Rows of vines follow the farm parcels under the circle.', hint: CROP_HINT },
  meadow: { label: 'Meadow', entry: 'meadows', stage: 'zone', zone: 'meadow', cover: 'meadow', note: 'The circle sets aside meadow, with grass tufts in the open ground.' },
  marsh: { label: 'Marsh', entry: 'marsh', stage: 'zone', zone: 'meadow', cover: 'wetland', note: 'The circle sets aside wetland, drawn with water dashes and tufts of grass.' },
  scrub: { label: 'Scrub', entry: 'scrub', stage: 'zone', zone: 'meadow', cover: 'scrub', note: 'The open ground under the circle grows low bushes.' },
  rock: { label: 'Rock and scree', entry: 'rock', stage: 'zone', zone: 'meadow', cover: 'rock', note: 'The circle exposes a patch of stone, drawn with boulders and scree.' },
  sand: { label: 'Sandy beach', entry: 'sand', stage: 'zone', zone: 'sand', cover: 'beach', note: 'The ground under the circle becomes a stretch of sand.' },
  seed: { label: 'Seed', stage: 'build', note: 'Its own seed for whatever stands right under the pin: the lot is laid out anew with it, and the building on it takes it for its roof, details and fate. Other seeds leave it as it is.', hint: 'Move the pin onto a building or a built-up lot.' },
  allotments: { label: 'Allotments', entry: 'allotments', stage: 'zone', zone: 'allot', note: 'The ground under the circle becomes allotment gardens.' },
} satisfies Record<string, PinKind>;
/** Catalogue entries, placement stages and descriptions for every supported pin. */
export const PIN_KINDS: Record<PinKindId, PinKind> = kinds;
export const PIN_KIND_IDS = Object.keys(PIN_KINDS) as PinKindId[];

/**
 * Dimensions of hand-placed monuments in metres. The footprint includes the basin or plinth,
 * and the court leaves a narrow walk round it when the pin provides paving of its own.
 */
export const MONUMENT_SIZE = {
  fountain: { footprint: 9.6, court: 14, height: 6.4 },
  statue: { footprint: 6.8, court: 10, height: 10.2 },
} as const;

/** Highest point of each hand-placed attraction in metres, including finials and pennants. */
export const ATTRACTION_HEIGHT = { circus: 17, windmill: 22, ferrisWheel: 34, bandstand: 10, balloon: 36, dinosaur: 15.2, watermill: 10, hedgeMaze: 2.2, shipwreck: 10 } as const;
/** A freestanding attraction for which a pin reserves an open plot. */
export type AttractionKind = keyof typeof ATTRACTION_HEIGHT;
/** Whether this site uses one of the hand-placed attraction models. */
export function isAttraction(kind: string): kind is AttractionKind {
  return Object.hasOwn(ATTRACTION_HEIGHT, kind);
}

/** The groups the panel lists the kinds in. */
export const PIN_GROUPS: { caption: string; kinds: PinKindId[] }[] = [
  { caption: 'Landmarks', kinds: ['worship', 'townhall', 'school', 'hospital', 'fire', 'castle', 'cemetery'] },
  { caption: 'Attractions', kinds: ['circus', 'windmill', 'ferrisWheel', 'bandstand', 'balloon', 'dinosaur', 'watermill', 'hedgeMaze', 'shipwreck', 'statue', 'fountain'] },
  { caption: 'Streets and shops', kinds: ['roundabout', 'signals', 'crossing', 'bus', 'fuel', 'parking', 'shop'] },
  { caption: 'Recreation', kinds: ['playground', 'football', 'tennis', 'basketball', 'track', 'pool', 'campsite'] },
  { caption: 'Work and transport', kinds: ['road', 'rail', 'station', 'harbour', 'ferry', 'airfield', 'chimney', 'quarry', 'farm'] },
  { caption: 'Ground', kinds: ['park', 'wood', 'water', 'sand', 'square', 'meadow', 'marsh', 'scrub', 'rock', 'field', 'orchard', 'vineyard', 'allotments'] },
  { caption: 'Variation', kinds: ['seed'] },
];

/** A pin on the picture. */
export type ImagePin = {
  /** Stable name for editing and reporting the placement outcome. */
  id: string;
  kind: PinKindId;
  /** Where it stands, in fractions of the picture's width (x) and height (y). */
  x: number;
  y: number;
  /** Ground kinds: the circle's radius, as a share of the picture's shorter side. */
  r: number;
  /** Ground kinds: the width of the circle's soft edge, as a share of the picture's shorter side, centred on the circle. Inside it the ground is held; across it the hold fades and the picture shapes the edge. */
  feather: number;
  /** Left out of the drawing, but kept. */
  off: boolean;
  /** Seed pins: the seed for what stands under the pin, 1–`SEED_MAX`. */
  seed?: number;
};

/** The largest seed, as the Seed section takes it. */
export const SEED_MAX = 99999;

/** Most pins a drawing keeps. */
export const PINS_MAX = 48;

/** One of the town's own sites, as the pin panel lists it: its kind, and where it stands on the picture, 0–1 across and down (`townSites()` in image-siting.ts). */
export type TownSite = { kind: PinKindId; x: number; y: number };

/**
 * The kinds of the town's own sites the pin panel lists, in its order: the facilities Amenities sets,
 * then the places of work and transport the land and style set, but not the street controls.
 */
export const TOWN_SITE_KINDS: readonly PinKindId[] = ['townhall', 'worship', 'school', 'hospital', 'fire', 'cemetery', 'castle', 'fountain', 'statue', 'football', 'tennis', 'basketball', 'track', 'pool', 'playground', 'campsite', 'parking', 'fuel', 'bus', 'shop', 'harbour', 'ferry', 'airfield', 'station', 'chimney', 'quarry', 'farm'];
/** The smallest and largest circle a ground pin takes, as a share of the picture's shorter side. */
export const PIN_RADIUS: [number, number] = [0.01, 0.3];
/** A new ground pin's circle. */
const PIN_RADIUS_NEW = 0.06;
/** The widest soft edge a ground pin takes, as a share of the picture's shorter side. */
export const PIN_FEATHER_MAX = 0.3;

/** Whether a kind takes ground under a circle rather than a spot. */
export const isGround = (kind: PinKindId) => PIN_KINDS[kind].stage === 'zone';

/** Whether a kind marks where a route crosses the edge of the drawing. */
export const isEdge = (kind: PinKindId) => PIN_KINDS[kind].edge === true;

/** The point on the edge of the drawing area `rect` ([x0, y0, x1, y1], sheet mm) nearest a sheet position, and the outward direction there on the sheet. */
export function edgePoint(rect: readonly number[], sx: number, sy: number): { sx: number; sy: number; nx: number; ny: number } {
  const [x0, y0, x1, y1] = rect;
  const x = Math.max(x0, Math.min(x1, sx)), y = Math.max(y0, Math.min(y1, sy));
  const gaps = [x - x0, y - y0, x1 - x, y1 - y];
  const side = gaps.indexOf(Math.min(...gaps));
  if (side === 0) return { sx: x0, sy: y, nx: -1, ny: 0 };
  if (side === 1) return { sx: x, sy: y0, nx: 0, ny: -1 };
  if (side === 2) return { sx: x1, sy: y, nx: 1, ny: 0 };
  return { sx: x, sy: y1, nx: 0, ny: 1 };
}

/** An edge pin moved onto the edge of the drawing area nearest it, for a picture `w` × `h` pixels placed at `placed`. Other pins are left as they are. */
export function onEdge<P extends Pick<ImagePin, 'kind' | 'x' | 'y'>>(pin: P, rect: readonly number[], placed: Placed, w: number, h: number): P {
  if (!isEdge(pin.kind)) return pin;
  const [sx, sy] = toSheet(placed, pin.x * w, pin.y * h);
  const e = edgePoint(rect, sx, sy);
  const [px, py] = toImage(placed, e.sx, e.sy);
  return { ...pin, x: px / w, y: py / h };
}

/**
 * Where a new edge pin starts, as fractions of the picture: on the edge opposite the last pin of its
 * kind when that one has no partner yet, so the two make a route across the drawing, and otherwise
 * halfway down the left edge.
 */
export function edgeStart(kind: PinKindId, pins: readonly ImagePin[], rect: readonly number[], placed: Placed, w: number, h: number): [number, number] {
  const [x0, y0, x1, y1] = rect;
  const same = pins.filter((p) => p.kind === kind);
  let sx = x0, sy = (y0 + y1) / 2;
  if (same.length % 2) {
    const [px, py] = toSheet(placed, same[same.length - 1].x * w, same[same.length - 1].y * h);
    const e = edgePoint(rect, px, py);
    sx = x0 + x1 - e.sx;
    sy = y0 + y1 - e.sy;
  }
  const [px, py] = toImage(placed, sx, sy);
  return [px / w, py / h];
}

/** Pins that take part in the drawing. */
export const activePins = (pins: readonly ImagePin[] | undefined) => (pins ?? []).filter((p) => !p.off && PIN_KINDS[p.kind]);

/**
 * A pin placed on the drawing: where it shows on the sheet (mm) and the ground under that (local
 * metres), and its circle and soft edge on the sheet (mm). An edge pin stands on the edge of the
 * drawing nearest it, and `out` is the way out of the drawing there, as a unit vector on the ground.
 */
export type PlacedPin = { id: string; kind: PinKindId; sx: number; sy: number; sr: number; sf: number; x: number; y: number; out?: [number, number]; seed?: number };

/** The pins on the sheet and the ground, for a picture `w` × `h` pixels placed at `placed`. */
export function placePins(pins: readonly ImagePin[] | undefined, cam: Pick<Camera, 'ground' | 'rect'>, placed: Placed, w: number, h: number): PlacedPin[] {
  const short = Math.min(placed.w, placed.h);
  return activePins(pins).map((p) => {
    let [sx, sy] = toSheet(placed, p.x * w, p.y * h);
    if (isEdge(p.kind)) {
      const e = edgePoint(cam.rect, sx, sy);
      const [x, y] = cam.ground(e.sx, e.sy);
      const [ox, oy] = cam.ground(e.sx + e.nx, e.sy + e.ny);
      const len = Math.hypot(ox - x, oy - y) || 1;
      return { id: p.id, kind: p.kind, sx: e.sx, sy: e.sy, sr: 0, sf: 0, x, y, out: [(ox - x) / len, (oy - y) / len] };
    }
    const [x, y] = cam.ground(sx, sy);
    return { id: p.id, kind: p.kind, sx, sy, sr: isGround(p.kind) ? p.r * short : 0, sf: isGround(p.kind) ? p.feather * short : 0, x, y, ...(p.kind === 'seed' ? { seed: p.seed ?? 1 } : {}) };
  });
}

/** The placed pins a stage reads. */
export const pinsAt = (pins: readonly PlacedPin[] | undefined, stage: PinStage) => (pins ?? []).filter((p) => PIN_KINDS[p.kind].stage === stage);

/** A key for caching a stage: the pins it reads and where they stand, and nothing else. */
export function pinsKey(pins: readonly ImagePin[] | undefined, stage: PinStage): string {
  // Point placements cache the ids that got a site. Ground outcomes are read from the finished land.
  const out = activePins(pins).filter((p) => PIN_KINDS[p.kind].stage === stage).map((p) => [p.kind, p.x, p.y, ...(isGround(p.kind) ? [p.r, p.feather] : [p.id]), ...(p.kind === 'seed' ? [p.seed ?? 1] : [])]);
  return out.length ? JSON.stringify(out) : '';
}

/**
 * How far from its pin a landmark or roundabout may stand, m: a few lots in town, more at coarse
 * scales, where a lot is a smaller target to point at.
 */
export const pinReach = (scale: number) => Math.max(80, (15 * scale) / 1000);

/** What became of each pin in the drawing: true where the town made it, false where nothing near it had room. */
export type PinOutcomes = Record<string, boolean>;

/** A pin's name in the interface: its kind, numbered among the pins of that kind. */
export function pinName(pin: ImagePin, pins: readonly ImagePin[]): string {
  const same = pins.filter((p) => p.kind === pin.kind);
  return same.length > 1 ? `${PIN_KINDS[pin.kind].label} ${same.indexOf(pin) + 1}` : PIN_KINDS[pin.kind].label;
}

/** A new pin's id, unique among `pins`. */
export function newPinId(pins: readonly ImagePin[]): string {
  let n = pins.length + 1;
  while (pins.some((p) => p.id === `p${n}`)) n++;
  return `p${n}`;
}

/** A new pin of a kind at a point of the picture, by default its middle. A seed pin takes `seed`. */
export function newPin(kind: PinKindId, pins: readonly ImagePin[], x = 0.5, y = 0.5, seed = 1): ImagePin {
  const pin: ImagePin = { id: newPinId(pins), kind, x, y, r: PIN_RADIUS_NEW, feather: 0, off: false };
  if (kind === 'seed') pin.seed = seed;
  return pin;
}

/** The seed pins among the placed pins, as `Town.seeds` keeps them: a point on the ground and its seed. */
export const seedPoints = (pins: readonly PlacedPin[] | undefined) => (pins ?? []).filter((p) => p.kind === 'seed').map((p) => ({ x: p.x, y: p.y, seed: p.seed ?? 1 }));

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Pins from storage or a link: known kinds, numbers in range. Anything broken is dropped. */
export function validPins(raw: unknown): ImagePin[] {
  if (!Array.isArray(raw)) return [];
  const out: ImagePin[] = [];
  for (const p of raw.slice(0, PINS_MAX)) {
    if (!p || typeof p !== 'object') continue;
    const r = p as Record<string, unknown>;
    const kind = PIN_KIND_IDS.find((k) => k === r.kind);
    if (!kind || !finite(r.x) || !finite(r.y)) continue;
    const id = typeof r.id === 'string' && /^[a-z0-9]{1,12}$/.test(r.id) && !out.some((o) => o.id === r.id) ? r.id : newPinId(out);
    out.push({
      id,
      kind,
      x: Math.max(-1, Math.min(2, r.x)),
      y: Math.max(-1, Math.min(2, r.y)),
      r: finite(r.r) ? Math.max(PIN_RADIUS[0], Math.min(PIN_RADIUS[1], r.r)) : PIN_RADIUS_NEW,
      feather: finite(r.feather) ? Math.max(0, Math.min(PIN_FEATHER_MAX, r.feather)) : 0,
      off: r.off === true,
      ...(kind === 'seed' ? { seed: finite(r.seed) ? Math.max(1, Math.min(SEED_MAX, Math.round(r.seed))) : 1 } : {}),
    });
  }
  return out;
}
