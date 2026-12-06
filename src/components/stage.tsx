import { useEffect, useLayoutEffect, useRef } from 'react';
import { DownloadIcon, Maximize2Icon, Minimize2Icon, PenToolIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { ToggleKey } from '@/components/ui/toggle-key';
import { cn } from '@/lib/utils';
import { metres, minutes, MONO_INK, num } from '../app/model';
import { usePlanPointer, type PlanPointer } from '../app/plan-pointer';
import { usePlotActivity } from '../app/plot-activity';
import type { RenderResult, RenderStatus } from '../app/renderer';
import type { Placed } from '../image-fit';
import type { Plan } from '../image-plan';
import { panelCount, panelOrigin, type Layout } from '../panels';
import { DrawingProgress } from './drawing-progress';
import { MaskEditor, type MaskEditing } from './mask-editor';
import { PinLayer, type PinEditing } from './pin-layer';
import { PinLens } from './pin-lens';
import { PlanLayer, PlanLegend } from './plan-layer';
import { SiteLayer, type SiteMarkers } from './site-layer';
import { PenDot } from './title-block';

export type Zoom = 'fit' | '0.5' | '1' | '2';

const TEXT_BUTTON = 'rounded-sm text-[13px] text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50';

type ToolbarProps = {
  zoom: Zoom;
  onZoom: (z: Zoom) => void;
  /** Whether the preview fills the window, with the side and bottom panels hidden. */
  full: boolean;
  onFull: (full: boolean) => void;
  status: RenderStatus;
  canDownload: boolean;
  /** How many sheets the drawing on show is split over: a set downloads as a ZIP of one SVG each. */
  sheets: number;
  onDownload: () => void;
  onAbout: () => void;
  onCatalogue: () => void;
  /** In image mode: the image laid over the preview, the preview blurred to show its tone, and the plan the town was laid out on. */
  look?: { overlay: boolean; squint: boolean; plan: boolean; onOverlay: (on: boolean) => void; onSquint: (on: boolean) => void; onPlan: (on: boolean) => void };
};

export function Toolbar({ zoom, onZoom, full, onFull, status, canDownload, sheets, onDownload, onAbout, onCatalogue, look }: ToolbarProps) {
  return (
    <div className="dark flex h-14 items-center gap-4 border-b border-black/40 bg-background px-[18px] text-foreground max-[900px]:h-auto max-[900px]:flex-wrap max-[900px]:gap-3 max-[900px]:px-4 max-[900px]:py-2.5">
      <div className="flex items-center gap-3">
        <span className="micro">Preview</span>
        <Segmented
          aria-label="Preview zoom"
          value={zoom}
          onValueChange={onZoom}
          className="h-8"
          items={[
            { value: 'fit', label: 'Fit' },
            { value: '0.5', label: '50%' },
            { value: '1', label: '100%' },
            { value: '2', label: '200%' },
          ]}
        />
        <Button
          variant="outline"
          size="icon"
          aria-label={full ? 'Exit full size' : 'Full size'}
          aria-pressed={full}
          title={full ? 'Exit full size (Esc)' : 'Full size'}
          onClick={() => onFull(!full)}
        >
          {full ? <Minimize2Icon /> : <Maximize2Icon />}
        </Button>
        {look && (
          <>
            <ToggleKey pressed={look.overlay} onPressedChange={look.onOverlay} className="w-auto" title="Lay the image over the drawing, to see how they line up">
              Image
            </ToggleKey>
            <ToggleKey pressed={look.squint} onPressedChange={look.onSquint} className="w-auto" title="Blur the drawing, to see the light and dark it makes from a step away">
              Squint
            </ToggleKey>
            <ToggleKey pressed={look.plan} onPressedChange={look.onPlan} className="w-auto" title="Colour the drawing by the zones the town was laid out in, with its settlements, to see why it is built as it is">
              Plan
            </ToggleKey>
          </>
        )}
      </div>
      <span role="status" className={cn('readout flex min-w-0 items-center gap-2 text-[11px] text-muted-foreground', status.state === 'error' && 'text-destructive')}>
        <span
          aria-hidden
          className={cn(
            'size-1.5 shrink-0 rounded-full transition-colors',
            status.state === 'working' && 'bg-signal shadow-[0_0_6px_var(--signal)] [animation:lamp_1s_ease-in-out_infinite]',
            status.state === 'idle' && 'bg-muted-foreground/40',
            status.state === 'error' && 'bg-destructive',
          )}
        />
        <span className="truncate">{status.text || (status.state === 'idle' && canDownload ? 'Ready' : '')}</span>
      </span>
      <div className="flex-1" />
      <button type="button" onClick={onCatalogue} className={TEXT_BUTTON}>
        Catalogue
      </button>
      <button type="button" onClick={onAbout} className={TEXT_BUTTON}>
        About
      </button>
      <Button variant="signal" size="lg" className="h-9 rounded-md px-3.5" disabled={!canDownload} onClick={onDownload} title={sheets > 1 ? `A ZIP of ${sheets} SVG files, one for each sheet` : undefined}>
        <DownloadIcon data-icon="inline-start" />
        {sheets > 1 ? `Download ${sheets} SVGs` : 'Download SVG'}
      </Button>
    </div>
  );
}

type PreviewProps = {
  result: RenderResult | null;
  /** Size of the drawing, mm: the sheet, or the wall a set of sheets makes. */
  sheet: [number, number];
  /** How the drawing is split over sheets, each shown as its own sheet of paper with the gaps between them. */
  layout: Layout;
  zoom: Zoom;
  pens: string[];
  mono: boolean;
  status: RenderStatus;
  /** Called with the sheet position (mm) of a click on the drawing. */
  onPick: (x: number, y: number) => void;
  /** In image mode, the image to lay over the drawing area, where it lies on the sheet. */
  overlay?: { url: string; placed: Placed; rect: [number, number, number, number] } | null;
  /** Blur the drawing to its tone, as seen from a step away. */
  squint?: boolean;
  /** In image mode, the mask being edited over the drawing; clicks then edit it instead of picking buildings. */
  masking?: MaskEditing | null;
  /** In image mode, the pin being edited over the drawing, to drag. */
  pinning?: PinEditing | null;
  /** In image mode, the town's own sites over the drawing, to see and pick. */
  sites?: SiteMarkers | null;
  /** In image mode, the plan the town was laid out on, over the drawing, with the legend's key for the town's own sites. */
  plan?: PlanShown | null;
};

/** The Plan view: the plan of the drawing on show, and whether the town's own sites show with it. */
export type PlanShown = { plan: Plan; sites?: { shown: boolean; onShow: (on: boolean) => void } };

/** How far Squint blurs, mm on the sheet: about what arm's length does to a pen line. */
const SQUINT_MM = 1.5;

export function Preview({ result, sheet, layout, zoom, pens, mono, status, onPick, overlay, squint = false, masking, pinning, sites, plan }: PreviewProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const ink = useRef<HTMLDivElement>(null);
  const pointer = usePlanPointer();

  const drawing = result?.svg;
  const several = panelCount(layout) > 1;
  useEffect(() => {
    if (!drawing) {
      ink.current!.replaceChildren();
      return;
    }
    // Parse as XML rather than HTML: the SVG is our own output, and this keeps it out of the HTML parser.
    const doc = new DOMParser().parseFromString(drawing, 'image/svg+xml');
    const svg = document.importNode(doc.documentElement, true) as unknown as SVGSVGElement;
    // Over a set of sheets the paper colour belongs on the sheets, not on the gaps between them.
    paper.current!.style.setProperty('--sheet-paper', svg.style.backgroundColor || 'var(--paper)');
    if (several) svg.style.backgroundColor = '';
    ink.current!.replaceChildren(svg);
  }, [drawing, several]);

  // Pen colours change without redrawing: just restyle the preview layers.
  useEffect(() => {
    const svg = ink.current!.querySelector('svg');
    if (!svg || mono) return;
    pens.forEach((c, i) => svg.querySelector<SVGGElement>(`#pen-${i + 1}`)?.setAttribute('stroke', c));
  }, [pens, mono, drawing]);

  useLayoutEffect(() => {
    const vp = viewport.current!;
    const layout = () => {
      const [w, h] = sheet;
      let scale: number;
      if (zoom === 'fit') {
        const pad = 48;
        scale = Math.min((vp.clientWidth - pad) / w, (vp.clientHeight - pad) / h);
      } else scale = Number(zoom) * (96 / 25.4);
      paper.current!.style.width = `${w * scale}px`;
      paper.current!.style.height = `${h * scale}px`;
      // Pixels per sheet mm, for anything sized on the sheet (Squint's blur).
      paper.current!.style.setProperty('--mm', `${scale}px`);
    };
    layout();
    const ro = new ResizeObserver(layout);
    ro.observe(vp);
    return () => ro.disconnect();
  }, [sheet, zoom]);

  // A click moves the pin being edited. Outside the editors it tries another look for a building.
  const pick = useRef(onPick);
  useLayoutEffect(() => {
    pick.current = (sx, sy) => {
      if (masking) return;
      if (!pinning) return onPick(sx, sy);
      const { pins, selected, placed, onChange } = pinning;
      const x = (sx - placed.x) / placed.w, y = (sy - placed.y) / placed.h;
      onChange(pins.map(p => p.id === selected ? { ...p, x, y } : p));
    };
  });
  useEffect(() => {
    const el = paper.current!;
    const click = (e: MouseEvent) => {
      // A click on a pin picks the pin, not the building under it.
      if (e.target instanceof Element && e.target.closest('[data-no-pick]')) return;
      const m = el.querySelector('svg')?.getScreenCTM();
      if (!m) return;
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
      pick.current(p.x, p.y);
    };
    el.addEventListener('click', click);
    return () => el.removeEventListener('click', click);
  }, []);

  const working = status.state === 'working';
  return (
    <div className="relative min-h-0">
      <div ref={viewport} className={cn('perforated absolute inset-0', zoom === 'fit' ? 'grid place-items-center overflow-hidden' : 'grid place-items-start overflow-auto p-6')}>
        <div
          ref={paper}
          title={result && !masking ? (pinning ? 'Click to move the selected pin here' : 'Click a building to try another look for it') : undefined}
          className={cn(
            'sheet relative cursor-crosshair transition-opacity duration-300',
            several ? 'overflow-visible' : cn('overflow-hidden', SHEET),
            // Fade the old drawing only once the progress card shows, so quick redraws don't flicker.
            working && 'opacity-55 delay-350',
          )}
        >
          {several && <Sheets layout={layout} sheet={sheet} />}
          <div ref={ink} className="relative size-full" style={squint ? { filter: `blur(calc(var(--mm) * ${SQUINT_MM}))` } : undefined} />
          <ImageLayers overlay={overlay} sites={sites} pinning={pinning} masking={masking} plan={plan?.plan} pointer={pointer} sheet={sheet} />
        </div>
      </div>
      {plan && <PlanLegend plan={plan.plan} pointer={pointer} sites={plan.sites} />}
      {pinning && !masking && <PinLens key={pinning.selected} pinning={pinning} drawing={drawing} pens={pens} mono={mono} />}
      <DrawingProgress status={status} />
    </div>
  );
}

/**
 * Image mode's layers over the drawing: the plan it was laid out on, the image itself, and one of
 * the town's own sites, the pin being edited, or the mask being edited, in that order of precedence.
 */
function ImageLayers({ overlay, sites, pinning, masking, plan, pointer, sheet }: Pick<PreviewProps, 'overlay' | 'sites' | 'pinning' | 'masking'> & { plan?: Plan; pointer: PlanPointer; sheet: [number, number] }) {
  let editor = null;
  if (masking) editor = <MaskEditor {...masking} sheet={sheet} />;
  else if (pinning) editor = <PinLayer {...pinning} sheet={sheet} />;
  else if (sites) editor = <SiteLayer {...sites} sheet={sheet} />;
  return (
    <>
      {plan && <PlanLayer plan={plan} pointer={pointer} sheet={sheet} />}
      {overlay && <ImageOverlay {...overlay} sheet={sheet} />}
      {editor}
    </>
  );
}

/** A sheet of paper lying on the stage. */
const SHEET = 'rounded-[2px] bg-paper shadow-[0_1px_2px_rgb(0_0_0/0.4),0_16px_48px_rgb(0_0_0/0.35)]';

/** The sheets of a set as they hang, each its own piece of paper, with the stage showing through the gaps. */
function Sheets({ layout, sheet }: { layout: Layout; sheet: [number, number] }) {
  const at = (v: number, of: number) => `${(v / of) * 100}%`;
  return Array.from({ length: panelCount(layout) }, (_, i) => {
    const [x, y] = panelOrigin(layout, i);
    return (
      <div
        key={i}
        aria-hidden
        className={cn('absolute', SHEET)}
        style={{ left: at(x, sheet[0]), top: at(y, sheet[1]), width: at(layout.sheet[0], sheet[0]), height: at(layout.sheet[1], sheet[1]), backgroundColor: 'var(--sheet-paper)' }}
      />
    );
  });
}

/** The image laid over the drawing area at half strength, placed as the town was laid out under it. */
function ImageOverlay({ url, placed, rect, sheet }: { url: string; placed: Placed; rect: [number, number, number, number]; sheet: [number, number] }) {
  const [x0, y0, x1, y1] = rect;
  const at = (v: number, of: number) => `${(v / of) * 100}%`;
  return (
    <div aria-hidden className="pointer-events-none absolute overflow-hidden" style={{ left: at(x0, sheet[0]), top: at(y0, sheet[1]), width: at(x1 - x0, sheet[0]), height: at(y1 - y0, sheet[1]) }}>
      <img src={url} alt="" className="absolute max-w-none opacity-50" style={{ left: at(placed.x - x0, x1 - x0), top: at(placed.y - y0, y1 - y0), width: at(placed.w, x1 - x0), height: at(placed.h, y1 - y0) }} />
    </div>
  );
}

const pct = (before: number, after: number) => (before > 0 ? `−${Math.round((1 - after / before) * 100)}%` : '');

/** Opens the plot dialog. A lit lamp replaces its icon while a plotter is connected. */
function PlotButton({ disabled, onPlot }: { disabled: boolean; onPlot: () => void }) {
  const activity = usePlotActivity();
  return (
    <Button variant="outline" className="shrink-0" disabled={disabled && !activity} onClick={onPlot} title={activity ?? 'Plot on a pen plotter, or download G-code'}>
      {activity ? <span aria-hidden className="mx-[5px] size-1.5 rounded-full bg-signal shadow-[0_0_6px_var(--signal)]" /> : <PenToolIcon data-icon="inline-start" />}
      Pen Plot
      {activity && <span className="sr-only">: {activity}</span>}
    </Button>
  );
}

export function Stats({ result, look, onPlot }: { result: RenderResult | null; look: string; onPlot: () => void }) {
  const likeness = result?.likeness?.look === look ? result.likeness : undefined;
  const rows = result ? result.stats.pens.map((p, i) => ({ p, i })).filter(({ p }) => p.lifts > 0) : [];
  const total = result?.stats.seconds || 1;
  const th = 'micro pb-2 text-left font-normal';
  const td = 'py-[5px] pr-3 align-middle';
  const scene = result
    ? [
        `${num(result.counts.buildings)} buildings`,
        result.counts.houses ? `${num(result.counts.houses)} with pitched roofs` : '',
        `${num(result.counts.trees)} trees`,
        result.counts.cars ? `${num(result.counts.cars)} cars` : '',
        result.counts.lamps ? `${num(result.counts.lamps)} lamps` : '',
      ]
        .filter(Boolean)
        .join(', ')
    : '';

  return (
    <footer className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-x-10 gap-y-2 border-t bg-background px-[22px] pt-3.5 pb-3 text-[13px] max-[900px]:grid-cols-1 max-[900px]:px-4">
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b border-foreground/70">
            <th className={th}>Pen, in plot order</th>
            <th className={cn(th, 'w-[28%]')}>
              <span className="sr-only">Share of plot time</span>
            </th>
            <th className={cn(th, 'text-right')}>Ink</th>
            <th className={cn(th, 'text-right')}>Lifts</th>
            <th className={cn(th, 'pr-0 text-right')}>Time</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ p, i }) => {
            const share = p.seconds / total;
            const color = result!.mono ? MONO_INK : p.color;
            return (
              <tr key={i} className="border-b">
                <td className={td}>
                  <span className="flex items-center gap-2">
                    <PenDot color={color} />
                    <span className="readout w-3 text-[11px] text-muted-foreground">{result!.mono ? '' : i + 1}</span>
                    {result!.mono ? 'Black' : p.name}
                  </span>
                </td>
                <td className={td} title={`${Math.round(share * 100)}% of plot time`}>
                  <span className="block h-1 rounded-r-full bg-muted">
                    <span className="block h-full rounded-r-full" style={{ width: `${Math.max(share * 100, 1.5)}%`, background: color }} />
                  </span>
                </td>
                <td className={cn(td, 'readout text-right')}>{metres(p.ink)}</td>
                <td className={cn(td, 'readout text-right')}>{num(p.lifts)}</td>
                <td className={cn(td, 'readout pr-0 text-right')}>{minutes(p.seconds)}</td>
              </tr>
            );
          })}
        </tbody>
        {result && (
          <tfoot>
            <tr>
              <td className={cn(td, 'pt-2 font-semibold')} colSpan={2}>
                All pens
              </td>
              <td className={cn(td, 'readout pt-2 text-right font-medium')}>{metres(result.stats.ink)}</td>
              <td className={cn(td, 'readout pt-2 text-right font-medium')}>{num(result.stats.lifts)}</td>
              <td className={cn(td, 'readout pt-2 pr-0 text-right font-medium')}>{minutes(result.stats.seconds)}</td>
            </tr>
          </tfoot>
        )}
      </table>
      <dl className="m-0 self-start">
        {result && (
          <>
            <div className="micro flex justify-between border-b border-foreground/70 pb-2">
              <span>Optimised for the plotter</span>
            </div>
            <div className="grid grid-cols-[96px_1fr] items-baseline gap-3 border-b py-1.5">
              <dt className="text-muted-foreground">Pen travel</dt>
              <dd className="readout m-0 flex items-baseline justify-between gap-2 text-[12px]">
                <span>
                  <span className="text-muted-foreground">{metres(result.stats.rawTravel)} → </span>
                  {metres(result.stats.travel)}
                </span>
                <span className="text-muted-foreground">{pct(result.stats.rawTravel, result.stats.travel)}</span>
              </dd>
            </div>
            <div className="grid grid-cols-[96px_1fr] items-baseline gap-3 border-b py-1.5">
              <dt className="text-muted-foreground">Pen lifts</dt>
              <dd className="readout m-0 flex items-baseline justify-between gap-2 text-[12px]">
                <span>
                  <span className="text-muted-foreground">{num(result.stats.rawLifts)} → </span>
                  {num(result.stats.lifts)}
                </span>
                <span className="text-muted-foreground">{pct(result.stats.rawLifts, result.stats.lifts)}</span>
              </dd>
            </div>
            <div className="grid grid-cols-[96px_1fr] items-baseline gap-3 border-b py-1.5">
              <dt className="text-muted-foreground">Scene</dt>
              <dd className="m-0 text-pretty">{scene}</dd>
            </div>
            {likeness && (
              <div className="grid grid-cols-[96px_1fr] items-baseline gap-3 border-b py-1.5">
                <dt className="text-muted-foreground">Likeness</dt>
                <dd
                  className="readout m-0 flex items-baseline justify-between gap-2 text-[12px]"
                  title="How closely the drawing, seen from a step away, matches the image's light, dark and colour through these pens: 0 is no better than blank paper, 100 a perfect match."
                >
                  <span>
                    {Math.round(Math.max(0, likeness.score) * 100)}
                    <span className="text-muted-foreground"> of 100</span>
                  </span>
                  <span className="text-muted-foreground">ΔE {likeness.dE[1].toFixed(3)}</span>
                </dd>
              </div>
            )}
            <div className="grid grid-cols-[96px_1fr] items-baseline gap-3 py-1.5">
              <dt className="text-muted-foreground">Drawn in</dt>
              <dd className="readout m-0 text-[12px]">{(result.ms / 1000).toFixed(1)} s</dd>
            </div>
          </>
        )}
      </dl>
      <div className="col-span-full flex items-end justify-between gap-4">
        <p className="m-0 text-[11.5px] text-muted-foreground">
          {result && `Times are estimates at ${result.speed} mm/s drawing, twice that for pen-up moves, plus 0.3 s per pen lift. Plot the pens top to bottom.`}
        </p>
        <PlotButton disabled={!result} onPlot={onPlot} />
      </div>
    </footer>
  );
}
