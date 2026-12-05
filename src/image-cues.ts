/**
 * How well a site of the town's own would fit the picture where it stands, and where the picture
 * asks for one (§3.7 of docs/plans/image-auto-placement.md): the tone the site lays down against
 * the zone it takes, whether the picture shows the kind's look there and how its outline runs
 * along the picture's edges, and cue points where a blob of that look and size stands out.
 * Everything reads the target's tone, edges and contours, never the pens, so the pens never move a site.
 */
import type { Camera } from './camera';
import { DARKEST, type Target } from './image-read';
import { blur, LABELS, lightnessAt, material, siteMaterial, type SiteLook } from './image-tone';
import type { ZonePin, Zones } from './image-zones';
import { pointInRing, ringArea } from './geo';
import { corners, type Rect } from './shape';

type Cam = Pick<Camera, 'sx' | 'sy' | 'ground'>;
/** A hash per decision at a map-fixed point. */
type Vary = (x: number, y: number, salt: number) => number;
/** A playing field the picture plainly shows: where it stands, how plainly, and the patch it shows, turned the way it lies. */
export type Field = { x: number; y: number; look: number; patch: Rect };

/**
 * The look a kind has in a picture: lighter than the ground round it (+1). A playing field, a court,
 * a pool or a car park shows as a pale patch in a photograph, though drawn, its markings can lay
 * down as much ink as the houses beside it. Kinds without a look are weighed by their tone alone.
 */
const LOOK: Partial<Record<SiteLook, 1 | -1>> = { football: 1, tennis: 1, basketball: 1, track: 1, pool: 1, parking: 1 };
/** Tone difference that counts as a full step of gain (target tone, 0–1), and the most the gain counts for either way. */
const GAIN_STEP = 0.3;
const GAIN_MOST = 1.5;
/** How much paler than its surround a patch must be to show a kind's look fully, and how much darker before it plainly doesn't. */
const LOOK_FULL = 0.15;
const LOOK_AGAINST = 0.03;
/** How much the tone may vary across the site before it plainly isn't one patch: a site half on a pale band and half off it doesn't show the look. */
const LOOK_SPREAD = 0.2;
/** What showing the look adds, and what an outline along the picture's edges adds on top. */
const LOOK_GAIN = 1.5;
const OUTLINE_GAIN = 1;
/** How far beyond the site its surround is read, as shares of its length and breadth: far enough that a pale patch somewhat larger than the site still shows against it. */
const RINGS = [0.5, 1];
/** Samples across the site each way, and along each side. */
const ACROSS = 6;
/** Difference of Gaussians: the ratio of the wider blur to the narrower, the sizes looked at against the site's own, the least response a cue needs, and the most cues kept for a kind. */
const DOG_RATIO = 1.5;
const DOG_SIZES = [1, DOG_RATIO, DOG_RATIO ** 2];
const DOG_LEAST = 0.05;
const CUES_MOST = 64;
/** The least size on the sheet worth looking for, mm across: smaller patches are noise in the picture, and the sites themselves no longer show much. */
const CUE_LEAST_MM = 6;
/** The fewest coarse cells to the narrowest blur: coarser is cheaper, and a box blur still holds its shape at this. */
const CUE_SIGMA_CELLS = 1.5;

/**
 * A place the picture asks for a kind: a ground point, how strongly it stands out, how large the
 * patch is against the site, and the way its contours run there, if they do (`SiteFit.axisOf()`).
 */
export type Cue = { x: number; y: number; strength: number; size: number; ux?: number; uy?: number };

/** The parts of a site's fit to the picture (`SiteFit.measure()`). */
export type Measure = { gain: number; look: number; outline: number };

/** A site's fit to the picture from its parts: its tone gain, and where it shows its look, that look and its outline. */
export const fitOf = ({ gain, look, outline }: Measure) => (look ? gain + look * (LOOK_GAIN + OUTLINE_GAIN * outline) : gain);

/** How plainly a cue must show its kind's look to count as one the picture plainly shows (`fieldHints()`, and sites beyond the budget). */
export const PLAIN = 0.5;
/** How strongly a playing field the picture plainly shows leans its ground to park before zoning, ΔE at full Likeness and look: a little more than a pin's soft edge. */
const FIELD_PULL = 0.25;
/** How far out the ground round a roundabout is read, as a share of its radius. */
const DISC_AROUND = 1.8;
/** How far out a field must end all round, as a share of its half diagonal; in how many directions it is looked for; and in what share of them it must end. */
const CLOSED_AT = 1.6;
const CLOSED_WAYS = 16;
const CLOSED_SHARE = 0.75;
/** How much larger than the patch the ground a field leans to park is, each way, at least and at most, as the seed has it. */
const FIELD_ROOM: readonly [number, number] = [1.15, 1.7];
/** How far a field's ground may turn from the way the picture's patch lies, radians: about 11°, so the patch's own way still shows. */
const FIELD_TURN = 0.2;
/** How often each corner of a field's ground is cut off at a slant, as by a street running past, and how far along each side at most. */
const FIELD_CUT = 0.35;
const FIELD_CUT_MOST = 0.4;
/** Ways a site is tried when the picture shows no clear direction. */
const AXES = Array.from({ length: 8 }, (_, i) => ({ ux: Math.cos((i * Math.PI) / 8), uy: Math.sin((i * Math.PI) / 8) }));

/** The lightness of paper as dark as a town gets, drawn in black. */
const REF_DARK = lightnessAt('#ffffff', '#000000', DARKEST);

/** How light pen coverage looks in black on white, in the target's tone: 0 as dark as a town gets, 1 bare paper. */
export function toneOfInk(c: readonly number[]): number {
  let r = 1;
  for (const v of c) r *= 1 - Math.max(0, Math.min(1, v));
  return (lightnessAt('#ffffff', '#000000', 1 - r) - REF_DARK) / (1 - REF_DARK);
}

/** A point of a four-cornered ring, `a` along its first side and `b` along its last, 0–1 inside it and beyond outside. */
function at(q: readonly number[], a: number, b: number): [number, number] {
  return [
    (1 - a) * (1 - b) * q[0] + a * (1 - b) * q[2] + a * b * q[4] + (1 - a) * b * q[6],
    (1 - a) * (1 - b) * q[1] + a * (1 - b) * q[3] + a * b * q[5] + (1 - a) * b * q[7],
  ];
}

/** How a town's sites fit one target through one camera. Built once per layout; cues are found once per kind. */
export class SiteFit {
  private readonly zone: Float32Array;
  private readonly kinds = new Map<SiteLook, number>();
  private readonly found = new Map<string, Cue[]>();
  private readonly plain = new Map<string, Field[]>();
  private readonly axed = new WeakSet<Cue>();
  private summed?: { tone: Float64Array; count: Float64Array };
  /** Sheet mm per ground metre, as an area's side. */
  readonly mm: number;

  constructor(
    readonly target: Target,
    readonly cam: Cam,
    /** The zones the sites would take; without them, sites are weighed by their look alone. */
    readonly z: Zones | undefined,
    readonly scale: number,
    readonly tilt: number,
    /** Likeness where a ground point stands: how far the picture may count there. */
    readonly likeness: (x: number, y: number) => number,
  ) {
    this.zone = new Float32Array(z ? z.W * z.H : 0).fill(NaN);
    const x0 = cam.sx(0, 0), y0 = cam.sy(0, 0, 0);
    this.mm = Math.sqrt(Math.abs((cam.sx(1, 0) - x0) * (cam.sy(0, 1, 0) - y0) - (cam.sx(0, 1) - x0) * (cam.sy(1, 0, 0) - y0)));
  }

  /** How far the picture may count at a ground point, 0–1. */
  weight(x: number, y: number): number {
    return Math.max(0, Math.min(1, this.likeness(x, y)));
  }

  /** The target's tone at a sheet point, or null where none of the picture shows. */
  private tone(sx: number, sy: number): number | null {
    const t = this.target;
    const i = Math.floor((sx - t.x0) / t.cell), j = Math.floor((sy - t.y0) / t.cell);
    if (i < 0 || j < 0 || i >= t.W || j >= t.H) return null;
    const c = j * t.W + i;
    return t.weight[c] < 0.5 ? null : t.tone[c];
  }

  /** The tone the zone at a ground point lays down, or null off the zones. */
  private zoneTone(x: number, y: number): number | null {
    const z = this.z;
    if (!z) return null;
    const i = Math.floor((x - z.x0) / z.cell), j = Math.floor((y - z.y0) / z.cell);
    if (i < 0 || j < 0 || i >= z.W || j >= z.H) return null;
    const c = j * z.W + i;
    if (Number.isNaN(this.zone[c])) this.zone[c] = toneOfInk(material(LABELS[z.label[c]], z.level[c], z.warmth[c], this.scale, this.tilt));
    return this.zone[c];
  }

  /** The tone a kind of site lays down over its footprint. */
  private kindTone(kind: SiteLook): number {
    let t = this.kinds.get(kind);
    if (t === undefined) this.kinds.set(kind, (t = toneOfInk(siteMaterial(kind, this.scale, this.tilt))));
    return t;
  }

  /**
   * How much a site of `kind` on the ground ring `q` (four corners) would bring the drawing nearer
   * the picture: the tone it lays down against the zones it takes, in steps of `GAIN_STEP`, and
   * where the picture shows the kind's look there, that look and how the site's outline runs along
   * the picture's edges. 0 where little of the picture shows.
   */
  fit(kind: SiteLook, q: readonly number[]): number {
    return fitOf(this.measure(kind, q));
  }

  /**
   * The parts of `fit()`: the tone gain; how plainly the picture shows the kind's look over the
   * site, 0–1 (an even patch paler than the ground round it for a pale kind); and, where it does,
   * how the outline runs along the picture's edges.
   */
  measure(kind: SiteLook, q: readonly number[]): Measure {
    const { cam } = this;
    const own = this.kindTone(kind);
    let gain = 0, inside = 0, squares = 0, n = 0;
    for (let j = 0; j < ACROSS; j++)
      for (let i = 0; i < ACROSS; i++) {
        const [x, y] = at(q, (i + 0.5) / ACROSS, (j + 0.5) / ACROSS);
        const t = this.tone(cam.sx(x, y), cam.sy(x, y, 0));
        if (t === null) continue;
        const was = this.zoneTone(x, y) ?? t;
        gain += Math.abs(t - was) - Math.abs(t - own);
        inside += t;
        squares += t * t;
        n++;
      }
    if (n < (ACROSS * ACROSS) / 3) return { gain: 0, look: 0, outline: 0 };
    gain = Math.max(-GAIN_MOST, Math.min(GAIN_MOST, gain / n / GAIN_STEP));
    const sign = LOOK[kind];
    if (!sign) return { gain, look: 0, outline: 0 };
    // The look: the site against the ground round it, on each side, so that a long pale band, open at its ends, isn't a pitch.
    const sides = [0, 0, 0, 0], counts = [0, 0, 0, 0];
    for (const r of RINGS) for (let k = 0; k < ACROSS; k++) {
      const s = (k + 0.5) / ACROSS;
      [[s, -r], [s, 1 + r], [-r, s], [1 + r, s]].forEach(([a, b], side) => {
        const [x, y] = at(q, a, b);
        const t = this.tone(cam.sx(x, y), cam.sy(x, y, 0));
        if (t === null) return;
        sides[side] += t;
        counts[side]++;
      });
    }
    const m = counts[0] + counts[1] + counts[2] + counts[3];
    if (!m) return { gain, look: 0, outline: 0 };
    const mean = inside / n;
    // Plainly not the look: the picture can only count against the site.
    if (sign * (mean - (sides[0] + sides[1] + sides[2] + sides[3]) / m) < -LOOK_AGAINST) return { gain: Math.min(0, gain), look: 0, outline: 0 };
    let contrast = Infinity;
    for (let k = 0; k < 4; k++) if (counts[k]) contrast = Math.min(contrast, sign * (mean - sides[k] / counts[k]));
    const spread = Math.sqrt(Math.max(0, squares / n - mean * mean));
    // Where much of the surround lies off the picture, the look can't be told.
    const around = Math.min(1, m / (0.75 * RINGS.length * 4 * ACROSS));
    const look = Math.min(1, Math.max(0, contrast) / LOOK_FULL) * Math.max(0, 1 - spread / LOOK_SPREAD) * around;
    return { gain, look, outline: look ? this.outline(q) : 0 };
  }

  /** How strongly the picture's edges run along a ground ring's sides on the sheet, 0–1. */
  outline(q: readonly number[]): number {
    const { cam, target: t } = this;
    let sum = 0, n = 0;
    for (let k = 0; k < 4; k++) {
      const ax = q[2 * k], ay = q[2 * k + 1], bx = q[(2 * k + 2) % 8], by = q[(2 * k + 3) % 8];
      const asx = cam.sx(ax, ay), asy = cam.sy(ax, ay, 0), bsx = cam.sx(bx, by), bsy = cam.sy(bx, by, 0);
      const along = Math.atan2(bsy - asy, bsx - asx);
      for (let s = 0; s < ACROSS; s++) {
        const f = (s + 0.5) / ACROSS;
        const ci = Math.floor((asx + (bsx - asx) * f - t.x0) / t.cell), cj = Math.floor((asy + (bsy - asy) * f - t.y0) / t.cell);
        n++;
        // Edges are thinned to their crest: take the strongest within a millimetre.
        let best = 0, dir = 0;
        for (let j = cj - 2; j <= cj + 2; j++)
          for (let i = ci - 2; i <= ci + 2; i++) {
            if (i < 0 || j < 0 || i >= t.W || j >= t.H) continue;
            const c = j * t.W + i;
            if (t.edge[c] > best) {
              best = t.edge[c];
              dir = t.dir[c];
            }
          }
        sum += best * Math.abs(Math.cos(dir - along));
      }
    }
    return n ? sum / n : 0;
  }

  /** Running sums of the target's tone and of the cells that show the picture, one row and column larger than the target. */
  private sums(): { tone: Float64Array; count: Float64Array } {
    if (this.summed) return this.summed;
    const t = this.target, W = t.W + 1;
    const tone = new Float64Array(W * (t.H + 1)), count = new Float64Array(W * (t.H + 1));
    for (let j = 0; j < t.H; j++) {
      let rowTone = 0, rowCount = 0;
      for (let i = 0; i < t.W; i++) {
        const c = j * t.W + i;
        if (t.weight[c] >= 0.5) {
          rowTone += t.tone[c];
          rowCount++;
        }
        tone[(j + 1) * W + i + 1] = tone[j * W + i + 1] + rowTone;
        count[(j + 1) * W + i + 1] = count[j * W + i + 1] + rowCount;
      }
    }
    return (this.summed = { tone, count });
  }

  /** The way a cue's patch lies on the ground, if the picture shows one, for a site `half` × `deep` m: worked out the first time it is asked for. */
  axisOf(c: Cue, [half, deep]: readonly [number, number]): { ux: number; uy: number } | undefined {
    if (c.ux === undefined && !this.axed.has(c)) {
      this.axed.add(c);
      Object.assign(c, this.axis(c.x, c.y, 1.5 * c.size * Math.hypot(half, deep)));
    }
    return c.ux !== undefined && c.uy !== undefined ? { ux: c.ux, uy: c.uy } : undefined;
  }

  /**
   * Which way the picture's contours run round a ground point within `r` metres, brought onto the
   * ground; undefined where the picture shows no clear direction there.
   */
  axis(x: number, y: number, r: number): { ux: number; uy: number } | undefined {
    const { cam, target: t } = this;
    const sx = cam.sx(x, y), sy = cam.sy(x, y, 0);
    const R = r * this.mm;
    let c2 = 0, s2 = 0, total = 0;
    for (let j = Math.max(0, Math.floor((sy - R - t.y0) / t.cell)); j <= Math.min(t.H - 1, Math.floor((sy + R - t.y0) / t.cell)); j++)
      for (let i = Math.max(0, Math.floor((sx - R - t.x0) / t.cell)); i <= Math.min(t.W - 1, Math.floor((sx + R - t.x0) / t.cell)); i++) {
        const c = j * t.W + i;
        const w = t.edge[c] * t.coherence[c];
        if (!w) continue;
        c2 += w * Math.cos(2 * t.dir[c]);
        s2 += w * Math.sin(2 * t.dir[c]);
        total += w;
      }
    if (total <= 0 || Math.hypot(c2, s2) < 0.3 * total) return undefined;
    const a = Math.atan2(s2, c2) / 2;
    const [gx, gy] = cam.ground(sx, sy), [hx, hy] = cam.ground(sx + Math.cos(a), sy + Math.sin(a));
    const len = Math.hypot(hx - gx, hy - gy);
    return len ? { ux: (hx - gx) / len, uy: (hy - gy) / len } : undefined;
  }

  /**
   * Playing fields the picture plainly shows where it counts, `half` × `deep` m or somewhat
   * larger: where each stands, how plainly, and the patch it shows, turned the way it lies. Zoning
   * leans the ground round it to park (`fieldGround()`, `fieldHints()`), and other sites keep off it.
   */
  fields([half, deep]: readonly [number, number]): Field[] {
    const key = `fields:${half}:${deep}`;
    const known = this.plain.get(key);
    if (known) return known;
    const out: Field[] = [];
    this.plain.set(key, out);
    for (const c of this.cues('football', [half, deep])) {
      if (!this.weight(c.x, c.y)) continue;
      let look = 0, axis = AXES[0];
      const way = this.axisOf(c, [half, deep]);
      for (const a of way ? [way] : AXES) {
        const m = this.measure('football', corners({ cx: c.x, cy: c.y, ux: a.ux, uy: a.uy, L: half * 2, w: deep * 2 }));
        if (m.look > look) [look, axis] = [m.look, a];
      }
      if (look < PLAIN || !this.closed(c, Math.hypot(half, deep))) continue;
      out.push({ x: c.x, y: c.y, look, patch: { cx: c.x, cy: c.y, ux: axis.ux, uy: axis.uy, L: half * 2 * c.size, w: deep * 2 * c.size } });
    }
    return out;
  }

  /**
   * Whether a pale patch the picture shows ends all round, so it is a field and not a crossing of
   * pale streets or the end of a pale band: the picture is darker than its middle in nearly every
   * direction a little beyond a site's size (`r` m, half its diagonal), and beyond the patch's.
   */
  private closed(c: Cue, r: number): boolean {
    const { cam } = this;
    let middle = 0, n = 0;
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const t = this.tone(cam.sx(c.x + (i * r) / 3, c.y + (j * r) / 3), cam.sy(c.x + (i * r) / 3, c.y + (j * r) / 3, 0));
        if (t === null) continue;
        middle += t;
        n++;
      }
    if (!n) return false;
    middle /= n;
    return [1, c.size].every((size) => {
      const d = CLOSED_AT * r * size;
      let darker = 0, seen = 0;
      for (let k = 0; k < CLOSED_WAYS; k++) {
        const a = (2 * Math.PI * k) / CLOSED_WAYS, x = c.x + d * Math.cos(a), y = c.y + d * Math.sin(a);
        const t = this.tone(cam.sx(x, y), cam.sy(x, y, 0));
        if (t === null) continue;
        seen++;
        if (t < middle - LOOK_AGAINST) darker++;
      }
      return seen >= CLOSED_WAYS / 2 && darker >= CLOSED_SHARE * seen;
    });
  }

  /**
   * Where the picture shows a blob of a kind's look about its size (`half` × `deep` m, half its
   * length and breadth) or somewhat larger: extrema over position and size of a difference of
   * Gaussians over the target's tone at the sizes the site has on the sheet (Lindeberg 1998), one
   * to a patch, as ground points, strongest first.
   */
  cues(kind: SiteLook, [half, deep]: readonly [number, number]): Cue[] {
    const key = `${kind}:${half}:${deep}`;
    const known = this.found.get(key);
    if (known) return known;
    const out: Cue[] = [];
    this.found.set(key, out);
    const sign = LOOK[kind];
    const t = this.target;
    // A disc of radius r answers most strongly at σ = r / √2.
    const r = Math.sqrt(half * deep) * this.mm;
    if (!sign || 2 * r < CUE_LEAST_MM) return out;
    const sigma = r / Math.SQRT2;
    // Coarse cells, so each blur stays cheap.
    const f = Math.max(1, Math.floor(sigma / (CUE_SIGMA_CELLS * t.cell)));
    const W = Math.ceil(t.W / f), H = Math.ceil(t.H / f), n = W * H;
    const sum = new Float32Array(n), weight = new Float32Array(n);
    const { tone, count } = this.sums();
    const corner = (i: number, j: number) => Math.min(j, t.H) * (t.W + 1) + Math.min(i, t.W);
    for (let j = 0; j < H; j++)
      for (let i = 0; i < W; i++) {
        const a = corner(i * f, j * f), b = corner((i + 1) * f, j * f), c = corner(i * f, (j + 1) * f), d = corner((i + 1) * f, (j + 1) * f);
        sum[j * W + i] = tone[d] - tone[b] - tone[c] + tone[a];
        weight[j * W + i] = count[d] - count[b] - count[c] + count[a];
      }
    const blurred = (s: number) => {
      const v = sum.slice(), w = weight.slice();
      blur(v, W, H, s);
      blur(w, W, H, s);
      for (let k = 0; k < n; k++) v[k] = w[k] > 0 ? v[k] / w[k] : 0;
      return { v, w };
    };
    const cell = f * t.cell, full = f * f;
    // Each size's wider blur is the next size's narrower one.
    const blurs = [...DOG_SIZES, DOG_RATIO * DOG_SIZES[DOG_SIZES.length - 1]].map((m) => blurred((m * sigma) / cell));
    const dogs = DOG_SIZES.map((_, m) => {
      const narrow = blurs[m], wide = blurs[m + 1];
      const dog = new Float32Array(n);
      for (let k = 0; k < n; k++) dog[k] = narrow.w[k] < 0.5 * full ? 0 : sign * (narrow.v[k] - wide.v[k]);
      return dog;
    });
    // Greater than every neighbour in position and size; ties go to the first.
    const found: Cue[] = [];
    for (let m = 0; m < dogs.length; m++)
      for (let j = 1; j < H - 1; j++)
        for (let i = 1; i < W - 1; i++) {
          const k = j * W + i, d = dogs[m][k];
          if (d < DOG_LEAST) continue;
          let top = true;
          for (let dm = Math.max(0, m - 1); dm <= Math.min(dogs.length - 1, m + 1) && top; dm++)
            for (let dj = -1; dj <= 1 && top; dj++)
              for (let di = -1; di <= 1; di++) {
                if (!di && !dj && dm === m) continue;
                const o = dogs[dm][k + dj * W + di];
                if (o > d || (o === d && (dm < m || (dm === m && dj * W + di < 0)))) {
                  top = false;
                  break;
                }
              }
          if (!top) continue;
          const [x, y] = this.cam.ground(t.x0 + (i + 0.5) * cell, t.y0 + (j + 0.5) * cell);
          found.push({ x, y, strength: d, size: DOG_SIZES[m] });
        }
    found.sort((a, b) => b.strength - a.strength || a.x - b.x || a.y - b.y);
    // One to a patch: a weaker cue within a stronger one's patch is the same patch.
    for (const c of found) {
      if (out.length >= CUES_MOST) break;
      if (out.some((o) => Math.hypot(o.x - c.x, o.y - c.y) < Math.max(o.size, c.size) * Math.hypot(half, deep))) continue;
      out.push(c);
    }
    return out;
  }
}

/**
 * The ground a playing field the picture shows takes, room and all, as a ring: its own size,
 * proportions and slight turn for each seed, off its middle within the room and with a corner or
 * two cut off at a slant, as real grounds lie between their streets. The patch always fits inside.
 */
export function fieldGround({ patch: p }: Field, vary: Vary): number[] {
  const k = (salt: number, i = 0) => vary(p.cx + i, p.cy, salt);
  const t = FIELD_TURN * (2 * k(14796) - 1);
  const cos = Math.cos(t), sin = Math.sin(t);
  // How long and broad the patch lies across the turned ground, which the room must hold.
  const needL = cos * p.L + Math.abs(sin) * p.w, needW = Math.abs(sin) * p.L + cos * p.w;
  const room = (salt: number) => FIELD_ROOM[0] + (FIELD_ROOM[1] - FIELD_ROOM[0]) * k(salt);
  const L = Math.max(needL * 1.05, p.L * room(14797)), w = Math.max(needW * 1.05, p.w * room(14798));
  // Off its middle by at most most of the room, so the patch keeps clear of the edge.
  const du = 0.4 * (L - needL) * (2 * k(14799) - 1), dv = 0.4 * (w - needW) * (2 * k(14229) - 1);
  const ux = p.ux * cos - p.uy * sin, uy = p.ux * sin + p.uy * cos;
  // The patch's corners on the ground's own axes, u along it and v across.
  const inside: [number, number][] = [];
  for (const a of [-1, 1]) for (const b of [-1, 1])
    inside.push([-du + (a * p.L * cos + b * p.w * sin) / 2, -dv + (-a * p.L * sin + b * p.w * cos) / 2]);
  const ring: number[] = [];
  const add = (u: number, v: number) => ring.push(p.cx + ux * (u + du) - uy * (v + dv), p.cy + uy * (u + du) + ux * (v + dv));
  // Counter-clockwise from (-L/2, -w/2), as `corners()` goes.
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([su, sv], i) => {
    let a = 0, b = 0;
    if (k(14230, i) < FIELD_CUT) {
      const fa = FIELD_CUT_MOST * (0.3 + 0.7 * k(14231, i)), fb = FIELD_CUT_MOST * (0.3 + 0.7 * k(14232, i));
      // As far as the patch lets the cut reach, short of its corner.
      const s = Math.min(1, ...inside.map(([u, v]) => 0.85 * ((L / 2 - su * u) / (fa * L) + (w / 2 - sv * v) / (fb * w))));
      if (s > 0.3) [a, b] = [s * fa * L, s * fb * w];
    }
    const alongU: [number, number] = [su * (L / 2 - a), (sv * w) / 2], alongV: [number, number] = [(su * L) / 2, sv * (w / 2 - b)];
    if (!a) add(...alongU);
    else for (const [u, v] of su * sv > 0 ? [alongV, alongU] : [alongU, alongV]) add(u, v);
  });
  return ring;
}

/**
 * Playing fields the picture plainly shows, `half` × `deep` m (half a pitch's length and breadth)
 * or somewhat larger, as soft zone pins that lean their ground (`fieldGround()`) to park as far as
 * Likeness lets the picture count. The street plan then leaves them open, as real towns lay out
 * their grounds before the streets round them, and the town's own pitches find them (§3.7 of
 * docs/plans/image-auto-placement.md).
 */
export function fieldHints(target: Target, cam: Cam, scale: number, tilt: number, likeness: (x: number, y: number) => number, size: readonly [number, number], vary: Vary): ZonePin[] {
  const fit = new SiteFit(target, cam, undefined, scale, tilt, likeness);
  return fit.fields(size).map((f) => {
    const ring = fieldGround(f, vary);
    const sr = Math.sqrt(Math.abs(ringArea(ring))) * fit.mm / 2;
    return { sx: cam.sx(f.x, f.y), sy: cam.sy(f.x, f.y, 0), sr, sf: sr, x: f.x, y: f.y, label: 'park', pull: FIELD_PULL * fit.weight(f.x, f.y) * f.look, ring };
  });
}

/**
 * How plainly the picture shows a roundabout of radius `r` m round a ground point, 0–1: a disc pale
 * all round against the ground round it, or a ring pale all round a darker island. The ground round
 * it is read in twelve directions and the middle one taken, so the pale streets running in don't count.
 */
export function discCue(target: Target, cam: Pick<Camera, 'sx' | 'sy'>, x: number, y: number, r: number): number {
  const tone = (dx: number, dy: number) => {
    const t = target;
    const sx = cam.sx(x + dx, y + dy), sy = cam.sy(x + dx, y + dy, 0);
    const i = Math.floor((sx - t.x0) / t.cell), j = Math.floor((sy - t.y0) / t.cell);
    return i < 0 || j < 0 || i >= t.W || j >= t.H || t.weight[j * t.W + i] < 0.5 ? null : t.tone[j * t.W + i];
  };
  // The palest a circle is all round, but for one stray sample: a pale street through it isn't pale all round.
  const allRound = (d: number, n: number) => {
    const ts: number[] = [];
    for (let a = 0; a < n; a++) {
      const t = tone(d * Math.cos((2 * Math.PI * a) / n), d * Math.sin((2 * Math.PI * a) / n));
      if (t !== null) ts.push(t);
    }
    return ts.length >= n - 1 ? ts.sort((a, b) => a - b)[1] : null;
  };
  const middle = tone(0, 0), disc = allRound(0.65 * r, 8), ring = allRound(0.9 * r, 12);
  const around: number[] = [];
  for (let a = 0; a < 12; a++) {
    const t = tone(DISC_AROUND * r * Math.cos((Math.PI * a) / 6), DISC_AROUND * r * Math.sin((Math.PI * a) / 6));
    if (t !== null) around.push(t);
  }
  if (middle === null || disc === null || ring === null || around.length < 8) return 0;
  around.sort((a, b) => a - b);
  const outside = (around[(around.length - 1) >> 1] + around[around.length >> 1]) / 2;
  const pale = Math.min(middle, disc) - outside;
  const loop = Math.min(ring - middle, ring - outside);
  return Math.max(0, Math.min(1, Math.max(pale, loop) / LOOK_FULL));
}

/** The share of a parcel's cells on an edge of the picture below which it shows no texture, and the tone a dotted texture is plainest at. */
const TEXTURE_LEAST = 0.04;
const TEXTURE_FULL = 0.12;

/**
 * How plainly the picture shows a crop over a parcel (ring, local metres), 0–1 each: rows, a
 * textured patch whose contours all run one way, as a vineyard's do; dots, a textured patch with
 * no one way, as an orchard's trees make; the way the rows run, brought onto the ground; and the
 * parcel's mean tone. Null where none of the picture shows there.
 */
export function cropLook(target: Target, cam: Cam, ring: readonly number[]): { rows: number; dots: number; tone: number; axis?: [number, number] } | null {
  const t = target;
  const sheet: number[] = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let k = 0; k < ring.length; k += 2) {
    const sx = cam.sx(ring[k], ring[k + 1]), sy = cam.sy(ring[k], ring[k + 1], 0);
    sheet.push(sx, sy);
    x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
  }
  const i0 = Math.max(0, Math.floor((x0 - t.x0) / t.cell)), i1 = Math.min(t.W - 1, Math.floor((x1 - t.x0) / t.cell));
  const j0 = Math.max(0, Math.floor((y0 - t.y0) / t.cell)), j1 = Math.min(t.H - 1, Math.floor((y1 - t.y0) / t.cell));
  let n = 0, tone = 0, edges = 0, coherent = 0, c2 = 0, s2 = 0;
  for (let j = j0; j <= j1; j += 2)
    for (let i = i0; i <= i1; i += 2) {
      const c = j * t.W + i;
      if (t.weight[c] < 0.5 || !pointInRing(t.x0 + (i + 0.5) * t.cell, t.y0 + (j + 0.5) * t.cell, sheet)) continue;
      n++;
      tone += t.tone[c];
      if (t.edge[c] > 0.15) edges++;
      coherent += t.coherence[c];
      c2 += t.coherence[c] * Math.cos(2 * t.dir[c]);
      s2 += t.coherence[c] * Math.sin(2 * t.dir[c]);
    }
  if (n < 8) return null;
  const texture = Math.max(0, Math.min(1, (edges / n - TEXTURE_LEAST) / (TEXTURE_FULL - TEXTURE_LEAST)));
  const one = coherent > 0 ? Math.hypot(c2, s2) / coherent : 0;
  const mean = tone / n;
  let axis: [number, number] | undefined;
  if (one > 0.3) {
    const a = Math.atan2(s2, c2) / 2, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const [gx, gy] = cam.ground(cx, cy), [hx, hy] = cam.ground(cx + Math.cos(a), cy + Math.sin(a));
    const len = Math.hypot(hx - gx, hy - gy);
    if (len) axis = [(hx - gx) / len, (hy - gy) / len];
  }
  return { rows: texture * one * (coherent / n), dots: texture * (1 - one) * (1 - Math.abs(2 * mean - 1)), tone: mean, axis };
}

/** How strongly rows in the picture ask for a vineyard, and a dotted texture for an orchard, against the tone gain, at full Likeness. */
const ROWS_ASK = 3;
const DOTS_ASK = 2;

/**
 * How much the picture asks for each crop on a farm parcel, as a factor on its odds (§9.1 of
 * docs/plans/image-auto-placement.md): the ink each crop lays down against a plain field's,
 * rows for a vineyard (with the way they run) and a dotted texture for an orchard, as far as
 * Likeness lets the picture count there.
 */
export function cropOdds(target: Target, cam: Cam, scale: number, tilt: number, likeness: (x: number, y: number) => number) {
  const field = toneOfInk(material('field', 0.5, 1, scale, tilt));
  const own = { orchard: toneOfInk(siteMaterial('orchard', scale, tilt)), vineyard: toneOfInk(siteMaterial('vineyard', scale, tilt)) };
  const gain = (t: number, kind: 'orchard' | 'vineyard') => Math.max(-GAIN_MOST, Math.min(GAIN_MOST, (Math.abs(t - field) - Math.abs(t - own[kind])) / GAIN_STEP));
  return (ring: number[]) => {
    let x = 0, y = 0;
    for (let k = 0; k < ring.length; k += 2) { x += ring[k]; y += ring[k + 1]; }
    const w = Math.max(0, Math.min(1, likeness((2 * x) / ring.length, (2 * y) / ring.length)));
    if (!w) return undefined;
    const look = cropLook(target, cam, ring);
    if (!look) return undefined;
    return {
      // Rows plain enough to show in a picture are vines more often than fruit trees.
      orchard: Math.exp(w * (gain(look.tone, 'orchard') + DOTS_ASK * look.dots - ROWS_ASK * look.rows)),
      vineyard: Math.exp(w * (gain(look.tone, 'vineyard') + ROWS_ASK * look.rows)),
      rows: look.rows > 0.2 ? look.axis : undefined,
    };
  };
}
