/**
 * Ground, green and trees for image mode (§13 of docs/plans/image-mode.md): the open land each
 * zone becomes, fields cut into a patchwork of parcels with tracks between, churchyards, and the
 * trees image mode plants itself (`Town.trees`), which the renderer draws like any other.
 */
import { pointInRing, ringArea, toRing } from './geo';
import type { Camera } from './camera';
import type { Block } from './image-blocks';
import { centre, inShape, type Footprints, type Ground } from './image-check';
import { PIN_KINDS, type PlacedPin } from './image-pins';
import { LABELS, type Label } from './image-tone';
import { maskOf, shapesOf, waterOf } from './image-water';
import { chamferDistance, type Zones } from './image-zones';
import { bestRect } from './shape';
import type { StyleId } from './styles';
import type { Area, Shape, Town, Way } from './tiles';

/** A hash per decision at a map-fixed point. */
type Vary = (x: number, y: number, salt: number) => number;
type GroundPins = { cam: Pick<Camera, 'sx' | 'sy'>; pins?: readonly PlacedPin[] };

/** The open land of a land plan, each kind from its zones' outline. */
export type Land = { water: Shape[]; waterCls: string[]; plazas: Shape[]; parks: Shape[]; wood: Shape[]; fields: Shape[]; allotments: Shape[]; cover: Area[]; landuse: Area[] };

/** The covers held by meadow, marsh, scrub and rock pins, each as a mask on the land plan. */
function meadowClaims(z: Zones, grass: Uint8Array, placement?: GroundPins): Map<string, Uint8Array> {
  const masks = new Map<string, Uint8Array>();
  if (!placement?.pins?.length) return masks;
  type Claim = { pin: PlacedPin; mask: Uint8Array };
  const claims: Claim[] = [], centres = new Map<number, Claim>();
  for (const p of placement.pins) {
    const { zone, cover } = PIN_KINDS[p.kind];
    if (zone !== 'meadow' || !cover) continue;
    let mask = masks.get(cover);
    if (!mask) {
      mask = new Uint8Array(grass.length);
      masks.set(cover, mask);
    }
    const claim = { pin: p, mask };
    claims.push(claim);
    const i = Math.floor((p.x - z.x0) / z.cell), j = Math.floor((p.y - z.y0) / z.cell);
    if (i >= 0 && i < z.W && j >= 0 && j < z.H) centres.set(z.sp[j * z.W + i], claim);
  }
  if (!claims.length) return masks;
  for (let k = 0; k < grass.length; k++) {
    if (!grass[k]) continue;
    // As in zoning, the centre superpixel is held even for a small or softly feathered pin.
    let claim = centres.get(z.sp[k]);
    if (!claim) {
      const x = z.x0 + (k % z.W + 0.5) * z.cell, y = z.y0 + (Math.floor(k / z.W) + 0.5) * z.cell;
      const sx = placement.cam.sx(x, y), sy = placement.cam.sy(x, y, 0);
      for (const candidate of claims) {
        const p = candidate.pin;
        const inset = p.sr - Math.hypot(sx - p.sx, sy - p.sy);
        if (inset >= p.sf / 2) claim = candidate;
        else if (p.kind !== 'meadow' && inset > -p.sf / 2) {
          // In the soft edge the denser patches of the image keep more of the requested texture.
          const t = 0.5 + inset / p.sf;
          if (t * t * (3 - 2 * t) > 1 - z.level[k]) claim = candidate;
        }
      }
    }
    if (claim) {
      claim.mask[k] = 1;
      if (claim.pin.kind !== 'meadow') grass[k] = 0;
    }
  }
  return masks;
}

/** How much wider than in the middling styles marsh grows at the water's edge, and scrub at a wood's, by style: marsh in wet countries, scrub in dry ones. Hand estimates until the amenity lab learns them (§9.2 of docs/plans/image-auto-placement.md). */
const MARSH_WIDTH: Partial<Record<StyleId, number>> = { dutch: 1.6, nordic: 1.3, british: 1.2, eastern: 1.1, mediterranean: 0.7, antipodean: 0.8, arid: 0.4 };
const SCRUB_WIDTH: Partial<Record<StyleId, number>> = { arid: 2, mediterranean: 1.7, antipodean: 1.6, american: 1.2, nordic: 0.8, dutch: 0.6 };
/** Meadow this near fields as well as a wood is rough ground, where scrub grows twice as wide, m. */
const ROUGH = 60;

/**
 * Meadow changes to marsh at a water margin and to scrub at a wood, wider in the styles that have
 * more of each and on rough ground between fields and woods, with hand-placed patches kept.
 */
function meadowCover(z: Zones, placement?: GroundPins, style?: StyleId): Area[] {
  const grass = maskOf(z, ['meadow']);
  if (!grass.includes(1)) return [];
  const cover: Area[] = [];
  const claims = meadowClaims(z, grass, placement);
  const kept = claims.get('meadow');
  // Rough ground lies between fields and woods.
  let fields: Float32Array | undefined;
  if (z.label.includes(LABELS.indexOf('field'))) {
    fields = Float32Array.from(z.label, l => l === LABELS.indexOf('field') ? 0 : Infinity);
    chamferDistance(fields, z.W, z.H);
  }
  const marsh = style ? MARSH_WIDTH[style] ?? 1 : 1, scrub = style ? SCRUB_WIDTH[style] ?? 1 : 1;
  // The wetter ground takes precedence where a wood runs down to the shore.
  for (const [edge, cls, base] of [['water', 'wetland', 30 * marsh], ['wood', 'scrub', 24 * scrub]] as const) {
    const source = LABELS.indexOf(edge);
    const pinned = claims.get(cls);
    const natural = z.label.includes(source);
    if (!pinned && !natural) continue;
    const fringe = pinned ?? new Uint8Array(grass.length);
    if (natural) {
      const distance = Float32Array.from(z.label, l => l === source ? 0 : Infinity);
      chamferDistance(distance, z.W, z.H, grass);
      for (let k = 0; k < fringe.length; k++) {
        const width = cls === 'scrub' && fields && fields[k] * z.cell <= ROUGH ? 2 * base : base;
        if (grass[k] && !kept?.[k] && distance[k] * z.cell <= width * (0.65 + 0.7 * z.level[k])) {
          fringe[k] = 1;
          grass[k] = 0;
        }
      }
    }
    for (const shape of shapesOf(fringe, z, 4)) cover.push({ shape, cls });
  }
  const rock = claims.get('rock');
  if (rock) for (const shape of shapesOf(rock, z, 4)) cover.push({ shape, cls: 'rock' });
  for (const shape of shapesOf(grass, z, 4)) cover.push({ shape, cls: 'meadow' });
  return cover;
}

/** Every kind of ground a land plan has, as the renderer takes it from the map. */
export function landOf(z: Zones, pins?: GroundPins, style?: StyleId): Land {
  const water = waterOf(z);
  const cover = meadowCover(z, pins, style);
  for (const shape of shapesOf(maskOf(z, ['sand']), z, 4)) cover.push({ shape, cls: 'beach' });
  // Land use under the buildings, so gardens, fences and works yards come with them.
  const landuse: Area[] = [
    ...shapesOf(maskOf(z, ['suburb', 'rows', 'old', 'blocks', 'towers']), z, 4).map((shape) => ({ shape, cls: 'residential' })),
    ...shapesOf(maskOf(z, ['works']), z, 4).map((shape) => ({ shape, cls: 'industrial' })),
  ];
  return {
    water: water.shapes,
    waterCls: water.cls,
    plazas: shapesOf(maskOf(z, ['plaza']), z, 4),
    parks: shapesOf(maskOf(z, ['park']), z, 4),
    wood: shapesOf(maskOf(z, ['wood']), z, 4),
    fields: shapesOf(maskOf(z, ['field']), z, 4),
    allotments: shapesOf(maskOf(z, ['allot']), z, 4),
    cover,
    landuse,
  };
}

/**
 * How a kind of open land is cut into a patchwork: strips this wide across it, m, cut this long
 * along it; pieces smaller than `min`, m², become `rest`; a share of the strip boundaries carries
 * a path of a class.
 */
type Patchwork = { strip: [number, number]; len: [number, number]; min: number; cls: string; rest: string; paths: number; path: { cls: string; unpaved?: boolean } };
/** Fields of 1–5 ha with farm tracks between (§13.2). */
export const FIELDS: Patchwork = { strip: [70, 150], len: [120, 280], min: 2500, cls: 'farmland', rest: 'meadow', paths: 0.5, path: { cls: 'track', unpaved: true } };
/** Allotment sites of a hectare or so, each its own way round, with footpaths between. */
export const ALLOTMENTS: Patchwork = { strip: [60, 110], len: [70, 150], min: 1200, cls: 'allotments', rest: 'meadow', paths: 1, path: { cls: 'footway' } };

type CropPin = PlacedPin & { kind: 'orchard' | 'vineyard' };

/**
 * How a town's farmland chooses its crops (§9.1 of docs/plans/image-auto-placement.md): the
 * style's shares of orchards and vineyards, whether a point lies near enough the town for the
 * orchards that ring villages, and how much the picture asks for each crop on a parcel (a factor
 * on its odds) and which way its rows run there.
 */
export type Crops = {
  share: readonly [number, number];
  nearTown?: (x: number, y: number) => boolean;
  look?: (ring: number[]) => { orchard: number; vineyard: number; rows?: [number, number] } | undefined;
};
/** The share of farm parcels that are orchards and vineyards, by style: hand estimates until the amenity lab learns them. A style whose places have no vineyards gets none. */
const CROP_SHARE: Partial<Record<StyleId, readonly [number, number]>> = {
  mediterranean: [0.15, 0.25], french: [0.1, 0.2], central: [0.12, 0.08], alpine: [0.12, 0.06], eastern: [0.12, 0.08],
  british: [0.08, 0.01], dutch: [0.1, 0], nordic: [0.05, 0], american: [0.08, 0.03], antipodean: [0.08, 0.06],
  arid: [0.15, 0.08], eastAsian: [0.1, 0.02], tropical: [0.15, 0],
};
/** The shares a style without its own has, as every style had before. */
const CROP_DEFAULT: readonly [number, number] = [0.12, 0.11];
/** A style's shares of orchards and vineyards. */
export const cropShare = (style: StyleId) => CROP_SHARE[style] ?? CROP_DEFAULT;
/** How much likelier orchards are near the town, and how much less beyond; the chance a parcel goes on with the crop of the one before it in its strip, and how much likelier a run starts beside one in the strip before. */
const ORCHARD_NEAR = 2;
const ORCHARD_FAR = 0.6;
const CROP_RUN = 0.55;
const CROP_BESIDE = 2;
/** The most of a field's parcels that may be planted. */
const CROP_MOST = 0.9;
/** Small garden orchards and vineyards need enough ground for a few rows, m². */
const SMALL_CROP = 120;

/** Choose a whole parcel's crop by its place on the sheet. The pin's own parcel always counts. */
function pinnedCrop(shape: Shape, pins: CropPin[], cam: GroundPins['cam'], vary: Vary): CropPin['kind'] | undefined {
  // As in zoning, pin centres take precedence, and the last of two centres on a parcel wins.
  for (let i = pins.length - 1; i >= 0; i--) if (inShape(shape, pins[i].x, pins[i].y)) return pins[i].kind;
  const [x, y] = centre(shape[0].pts);
  if (!inShape(shape, x, y)) return;
  const sx = cam.sx(x, y), sy = cam.sy(x, y, 0);
  for (let i = pins.length - 1; i >= 0; i--) {
    const p = pins[i];
    const inset = p.sr - Math.hypot(sx - p.sx, sy - p.sy);
    if (inset >= p.sf / 2) return p.kind;
    if (inset > -p.sf / 2) {
      const t = 0.5 + inset / p.sf;
      if (vary(x, y, 14775) < t * t * (3 - 2 * t)) return p.kind;
    }
  }
}

/** Cut fields and allotments into parcels, choosing crops (by `crops`, or as every style once did) and laying tracks along strip boundaries. */
export function patchwork(fields: Shape[], P: Patchwork, vary: Vary, placement?: GroundPins, crops?: Crops): { cover: Area[]; tracks: Way[] } {
  const cover: Area[] = [];
  const tracks: Way[] = [];
  const pins = P.cls === 'farmland' ? placement?.pins?.filter((p): p is CropPin => p.kind === 'orchard' || p.kind === 'vineyard') : undefined;
  for (const field of fields) {
    const { rect } = bestRect(field[0].pts);
    if (!rect) continue;
    const { cx, cy } = rect;
    const u: [number, number] = [rect.ux, rect.uy];
    const v: [number, number] = [-rect.uy, rect.ux];
    const half = [rect.L / 2, rect.w / 2];
    let b = -half[1];
    // The crops of the strip before, along it, for parcels beside them.
    let before: [number, number, string][] = [];
    for (let row = 0; b < half[1]; row++) {
      const strip: [number, number, string][] = [];
      const r = (salt: number) => vary(cx + v[0] * b, cy + v[1] * b, salt);
      const width = P.strip[0] + (P.strip[1] - P.strip[0]) * r(14070);
      const b1 = Math.min(half[1], b + width);
      // The last strip takes what is left rather than leave a sliver.
      const top = half[1] - b1 < P.strip[0] * 0.5 ? half[1] : b1;
      let a = -half[0] - P.len[1] * r(14071);
      while (a < half[0]) {
        const q = (salt: number) => vary(cx + u[0] * a + v[0] * b, cy + u[1] * a + v[1] * b, salt);
        // Some parcels are shorter than the strip is wide, so they run, and are ploughed, across it.
        const across = P.cls === 'farmland' && q(14083) < 0.3;
        const a1 = a + (across ? width * (0.45 + 0.3 * q(14072)) : P.len[0] + (P.len[1] - P.len[0]) * q(14072));
        const at = (s: number, t: number) => [cx + u[0] * s + v[0] * t, cy + u[1] * s + v[1] * t];
        const box = [...at(a, b), ...at(a1, b), ...at(a1, top), ...at(a, top)];
        const outer = clip(field[0].pts, box);
        const area = outer ? ringArea(outer) : 0;
        if (outer && (area >= P.min || (pins?.length && area >= SMALL_CROP))) {
          const holes = field
            .slice(1)
            .map((h) => clip(h.pts, box))
            .filter((h): h is number[] => !!h && Math.abs(ringArea(h)) > 1);
          const shape: Shape = [outer, ...holes].map((pts) => ({ pts, seam: new Uint8Array(pts.length / 2) }));
          // Fruit trees and vines occupy whole parcels and follow the same farm tracks.
          const crop = P.cls === 'farmland' ? q(14708) : 1;
          let [orchard, vineyard] = crops?.share ?? CROP_DEFAULT;
          const look = crops && area >= P.min ? crops.look?.(outer) : undefined;
          if (crops && area >= P.min) {
            const [mx, my] = centre(outer);
            if (crops.nearTown) orchard *= crops.nearTown(mx, my) ? ORCHARD_NEAR : ORCHARD_FAR;
            // Orchards and vineyards come in runs: a strip goes on with its crop more often than not, and
            // a run starts more readily beside one, while a run starts rarely enough elsewhere that the
            // crop keeps its share of the farmland.
            const last = strip[strip.length - 1]?.[2];
            const beside = before.filter(([s0, s1]) => s1 > a && s0 < a1).map(([, , c]) => c);
            // The chance a run starts, with the share of strips beside one taken out again.
            const start = (share: number) => (share * (1 - CROP_RUN)) / ((1 - Math.min(0.9, share)) * (1 + share * (CROP_BESIDE - 1)));
            const run = (share: number, kind: string) => (share <= 0 ? 0 : last === kind ? CROP_RUN : start(share) * (beside.includes(kind) ? CROP_BESIDE : 1));
            [orchard, vineyard] = [run(orchard, 'orchard'), run(vineyard, 'vineyard')];
            if (look) {
              orchard *= look.orchard;
              vineyard *= look.vineyard;
            }
            const all = orchard + vineyard;
            if (all > CROP_MOST) [orchard, vineyard] = [(orchard * CROP_MOST) / all, (vineyard * CROP_MOST) / all];
          }
          const usual = area < P.min ? P.rest : crop < orchard ? 'orchard' : crop < orchard + vineyard ? 'vineyard' : P.cls;
          strip.push([a, a1, usual]);
          const planted = pins?.length && placement && area + holes.reduce((sum, h) => sum + ringArea(h), 0) >= SMALL_CROP
            ? pinnedCrop(shape, pins, placement.cam, vary) : undefined;
          const parcel: Area = { shape: planted || area >= P.min ? shape : [shape[0]], cls: planted ?? usual };
          if (planted === 'orchard') parcel.pinnedOrchard = true;
          // Rows run the way the picture shows them.
          if (!planted && look?.rows && (usual === 'orchard' || usual === 'vineyard')) parcel.rows = look.rows;
          cover.push(parcel);
        } else if (outer && area > 1) cover.push({ shape: [{ pts: outer, seam: new Uint8Array(outer.length / 2) }], cls: P.rest });
        a = a1;
      }
      // A track along the boundary with the next strip, where it runs inside the field.
      if (top < half[1] && r(14073) < P.paths) {
        let run: number[] = [];
        const flush = () => {
          if (run.length >= 2 * 2 && Math.hypot(run[run.length - 2] - run[0], run[run.length - 1] - run[1]) >= 60) tracks.push({ pts: run, kind: 'path', width: 0, ...P.path });
          run = [];
        };
        for (let s = -half[0]; s <= half[0]; s += 8) {
          const x = cx + u[0] * s + v[0] * top;
          const y = cy + u[1] * s + v[1] * top;
          const inside = pointInRing(x, y, field[0].pts) && !field.slice(1).some((h) => pointInRing(x, y, h.pts));
          if (inside) run.push(x, y);
          else flush();
        }
        flush();
      }
      b = top;
      before = strip;
    }
  }
  return { cover, tracks };
}

/** Sutherland–Hodgman: a ring clipped to a convex counter-clockwise quad; null if nothing is left. */
function clip(ring: number[], quad: number[]): number[] | null {
  let pts = ring;
  for (let e = 0; e < 4 && pts.length >= 6; e++) {
    const ax = quad[e * 2];
    const ay = quad[e * 2 + 1];
    const bx = quad[((e + 1) % 4) * 2];
    const by = quad[((e + 1) % 4) * 2 + 1];
    const side = (x: number, y: number) => (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    const out: number[] = [];
    for (let i = 0, n = pts.length; i < n; i += 2) {
      const j = (i + 2) % n;
      const [px, py, qx, qy] = [pts[i], pts[i + 1], pts[j], pts[j + 1]];
      const sp = side(px, py);
      const sq = side(qx, qy);
      if (sp >= 0) out.push(px, py);
      if (sp >= 0 !== sq >= 0) {
        const t = sp / (sp - sq);
        out.push(px + (qx - px) * t, py + (qy - py) * t);
      }
    }
    pts = out;
  }
  return pts.length >= 6 ? pts : null;
}

/** Trees: courtyards this large get them, m², at about this spacing, m, as crowns of this radius and height. */
const COURT_TREES: Partial<Record<Label, { min: number; spacing: number; r: number; h: number }>> = {
  blocks: { min: 2000, spacing: 16, r: 4.5, h: 13 },
  rows: { min: 600, spacing: 15, r: 3.2, h: 9 },
  old: { min: 600, spacing: 18, r: 3.5, h: 10 },
};
/** Churchyards are planted at about this spacing, m, with dark conifers among broadleaf trees. */
const YARD_SPACING = 14;

/**
 * The trees image mode plants itself: a few big trees in the courtyards of perimeter blocks,
 * and trees round each churchyard. Each stands on open ground, clear of buildings, roads and
 * water by its crown.
 */
export function treesOf(blocks: Block[], yards: Area[], laid: Footprints, ground: Ground, vary: Vary): Town['trees'] {
  const trees: Town['trees'] = [];
  /** Whether a crown is clear; a yard's own trees may stand on the ground set aside for it. */
  const clear = (x: number, y: number, r: number, yard = false) => {
    const free = (u: string | null) => !u || (yard && u === 'a reserved site');
    if (laid.covers(x, y) || !free(ground.under(x, y, r))) return false;
    for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r]]) if (laid.covers(x + dx, y + dy) || !free(ground.under(x + dx, y + dy))) return false;
    return true;
  };
  /** Trees over a ring on a jittered grid, kept `edge` m in from its outline and at most `band` m. */
  const scatter = (ring: number[], spacing: number, edge: number, plant: (x: number, y: number, r: (salt: number) => number) => { r: number; h: number; conifer: boolean } | null, band = Infinity, yard = false) => {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let k = 0; k < ring.length; k += 2) [x0, y0, x1, y1] = [Math.min(x0, ring[k]), Math.min(y0, ring[k + 1]), Math.max(x1, ring[k]), Math.max(y1, ring[k + 1])];
    // The grid is map-fixed, so a courtyard's trees don't shift with its outline.
    for (let gy = Math.floor(y0 / spacing) * spacing; gy < y1; gy += spacing)
      for (let gx = Math.floor(x0 / spacing) * spacing; gx < x1; gx += spacing) {
        const r = (salt: number) => vary(gx, gy, salt);
        const x = gx + spacing * (0.2 + 0.6 * r(14074));
        const y = gy + spacing * (0.2 + 0.6 * r(14075));
        if (!pointInRing(x, y, ring)) continue;
        const inside = toRing(x, y, ring);
        if (inside < edge || inside > band) continue;
        const t = plant(x, y, r);
        if (t && clear(x, y, t.r, yard)) trees.push({ x, y, ...t });
      }
  };
  for (const b of blocks) {
    const c = COURT_TREES[b.label];
    if (!c || !b.court || ringArea(b.court) < c.min) continue;
    scatter(b.court, c.spacing, c.r + 1, (_, __, r) => (r(14076) < 0.75 ? { r: c.r * (0.8 + 0.4 * r(14077)), h: c.h * (0.85 + 0.3 * r(14078)), conifer: false } : null));
  }
  for (const y of yards) {
    const ring = y.shape[0].pts;
    // A town cemetery, pinned or the town's own, keeps its trees along its walls, so the rows of headstones show.
    scatter(ring, YARD_SPACING, 2.5, (_, __, r) => (r(14079) < 0.6 ? { r: 2.2 + r(14080), h: 8 + 4 * r(14081), conifer: r(14082) < 0.5 } : null), y.reserved || y.sitePin ? 9 : Infinity, true);
  }
  return trees;
}
