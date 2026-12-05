/**
 * The Plan view of an image-mode drawing: how the town was planned, on a grid over the drawing
 * area, for the preview to lay over the drawing so you can see why it is built as it is. Each
 * cell holds the zone its ground was given, how densely built and how many roofs pitched, how
 * light the picture asks the drawing to be there and how light that zone draws, and the
 * settlement it belongs to. The worker builds it (`planOf()` in `image.ts`); this module draws
 * nothing and imports no drawing code, so the interface can use it too.
 */
import type { Label } from './image-tone';

/** A settlement as the Plan view shows it: its rank, homes and jobs, and its centre on the sheet, mm. */
export type PlanSettlement = {
  /** Hamlet, village, small town, town or city. */
  rank: string;
  /** 0 for a hamlet up to 4 for a city. */
  level: number;
  homes: number;
  jobs: number;
  /** Whether it runs on past the land plan, so that its rank comes from what its fabric says the rest must be. */
  open: boolean;
  x: number;
  y: number;
};

/** How the town was planned, on a grid of `cell` mm over the drawing area: cell (i, j) has its corner at (x0 + i cell, y0 + j cell). */
export type Plan = {
  x0: number;
  y0: number;
  cell: number;
  W: number;
  H: number;
  /** The zone labels in index order. */
  labels: readonly Label[];
  /** Index into `labels` per cell, or `NONE` off the drawing area. */
  label: Uint8Array;
  /** How densely the zone is built or planted, and for built zones the share of pitched roofs, 0–255. */
  level: Uint8Array;
  warmth: Uint8Array;
  /**
   * How light the picture asks the drawing to be (0 the darkest a town gets, 254 bare paper), or
   * `NONE` where there is no picture; and how light the zone draws there, on the same scale.
   */
  tone: Uint8Array;
  ink: Uint8Array;
  /** Index into `settlements` per cell, or −1. */
  settlement: Int32Array;
  settlements: PlanSettlement[];
  /** The share of the drawing area each label takes, by index into `labels`. */
  shares: number[];
};

/** No zone, or no picture, in a cell of the plan. */
export const NONE = 255;

/**
 * What each zone is called, what it builds, and its colour in the Plan view (sRGB). Like the pen
 * colours, these are data: a land-use map's water blue and greens, and the built zones warming
 * from apricot suburbs to brick-red old town, then mauve and violet for blocks and towers. They are
 * light enough to lay over the drawing by multiplying, so the ink still shows through.
 */
export const ZONES: Record<Label, { name: string; note: string; colour: [number, number, number] }> = {
  water: { name: 'Water', note: 'Lakes, rivers and sea, with a shore round them.', colour: [110, 165, 230] },
  plaza: { name: 'Square', note: 'Paved squares, which can draw a church and the town hall beside them.', colour: [200, 196, 188] },
  sand: { name: 'Sand', note: 'Beaches along larger water.', colour: [248, 234, 165] },
  meadow: { name: 'Meadow', note: 'Open grassland, with scrub, marsh or rock in places.', colour: [205, 232, 160] },
  field: { name: 'Fields', note: 'Farmland in a patchwork of fields, with tracks and barns.', colour: [222, 205, 105] },
  park: { name: 'Park', note: 'Parks with paths, lawns and trees.', colour: [125, 200, 120] },
  allot: { name: 'Allotments', note: 'Allotment gardens with their sheds.', colour: [170, 185, 85] },
  wood: { name: 'Wood', note: 'Woodland.', colour: [70, 145, 95] },
  works: { name: 'Industry', note: 'Factory halls and their yards.', colour: [160, 165, 200] },
  suburb: { name: 'Suburb', note: 'Detached houses in gardens.', colour: [252, 208, 130] },
  rows: { name: 'Terraces', note: 'Rows of houses that share their walls.', colour: [240, 138, 112] },
  old: { name: 'Old town', note: 'Tall, close-packed houses round narrow streets.', colour: [205, 90, 80] },
  blocks: { name: 'Blocks', note: 'Apartment blocks round courtyards.', colour: [195, 125, 195] },
  towers: { name: 'Towers', note: 'Tall buildings standing on open ground.', colour: [135, 105, 205] },
};

/** Zones that are buildings, with a density and a share of pitched roofs worth reading out. */
export const BUILT_ZONES: ReadonlySet<Label> = new Set(['works', 'suburb', 'rows', 'old', 'blocks', 'towers']);

/** The cell of the plan under a sheet position, mm, or −1 off it or where it has no zone. */
export function planCell(plan: Plan, x: number, y: number): number {
  const i = Math.floor((x - plan.x0) / plan.cell), j = Math.floor((y - plan.y0) / plan.cell);
  if (i < 0 || j < 0 || i >= plan.W || j >= plan.H) return -1;
  const c = j * plan.W + i;
  return plan.label[c] === NONE ? -1 : c;
}
