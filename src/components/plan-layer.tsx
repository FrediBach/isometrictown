import { useEffect, useRef, useSyncExternalStore } from 'react';
import { ToggleKey } from '@/components/ui/toggle-key';
import { cn } from '@/lib/utils';
import { num } from '../app/model';
import { usePointed, type PlanPointer, type Pointed } from '../app/plan-pointer';
import { BUILT_ZONES, NONE, planCell, ZONES, type Plan } from '../image-plan';

/** The zone the legend picks out, as long as the plan on show has any of it. */
function picked(plan: Plan, p: Pointed): number | null {
  const l = p.row ?? p.held;
  return l !== null && plan.shares[l] > 0 ? l : null;
}

const rgb = ([r, g, b]: readonly number[]) => `rgb(${r} ${g} ${b})`;
const at = (v: number, of: number) => `${(v / of) * 100}%`;
const percent = (v: number) => `${Math.round(v * 100)}%`;
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

/**
 * The Plan view over the drawing: each zone's colour multiplied into the paper, so the ink still
 * shows through, and a chip at the centre of each village or larger settlement. Pointing at the
 * drawing tells the legend what lies under the cursor; clicks still reach the drawing.
 */
export function PlanLayer({ plan, pointer, sheet }: { plan: Plan; pointer: PlanPointer; sheet: [number, number] }) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  // Only the zone picked out redraws the layer; the cursor moving over it doesn't.
  const only = useSyncExternalStore(pointer.subscribe, () => picked(plan, pointer.get()));

  useEffect(() => {
    const el = canvas.current!;
    el.width = plan.W;
    el.height = plan.H;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(plan.W, plan.H);
    const colours = plan.labels.map((l) => ZONES[l].colour);
    const d = img.data;
    for (let c = 0; c < plan.label.length; c++) {
      const l = plan.label[c];
      if (l === NONE || (only !== null && l !== only)) continue;
      const [r, g, b] = colours[l];
      d[c * 4] = r;
      d[c * 4 + 1] = g;
      d[c * 4 + 2] = b;
      d[c * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, [plan, only]);

  // The sheet the layer lies on reports where the cursor is, without taking clicks from it.
  useEffect(() => {
    const el = root.current!.parentElement!;
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      pointer.set({ at: [((e.clientX - r.left) / r.width) * sheet[0], ((e.clientY - r.top) / r.height) * sheet[1]] });
    };
    const leave = () => pointer.set({ at: null });
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    return () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
      leave();
    };
  }, [pointer, sheet]);

  const towns = plan.settlements.filter((s) => s.level >= 1 && planCell(plan, s.x, s.y) >= 0);
  return (
    <div ref={root} aria-hidden className="pointer-events-none absolute inset-0">
      <canvas
        ref={canvas}
        className="absolute opacity-80 mix-blend-multiply"
        style={{ left: at(plan.x0, sheet[0]), top: at(plan.y0, sheet[1]), width: at(plan.W * plan.cell, sheet[0]), height: at(plan.H * plan.cell, sheet[1]) }}
      />
      {towns.map((s, i) => (
        <div
          key={i}
          className="absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-full border border-foreground/25 bg-card/90 py-px pr-2 pl-1.5 text-[11px] whitespace-nowrap text-foreground shadow-[0_1px_3px_rgb(0_0_0/0.25)]"
          style={{ left: at(s.x, sheet[0]), top: at(s.y, sheet[1]) }}
        >
          <span className="size-2 rounded-full border-[1.5px] border-foreground" />
          {capital(s.rank)}
          <span className="readout text-muted-foreground">{num(s.homes)}</span>
        </div>
      ))}
    </div>
  );
}

/** A small patch of grey as light as `tone` (0 the darkest a town gets, 1 bare paper). */
function ToneSwatch({ tone }: { tone: number }) {
  const g = Math.round(255 * (0.18 + 0.8 * tone));
  return <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-[2px] ring-1 ring-foreground/50" style={{ background: rgb([g, g, g]) }} />;
}

/** What lies under the cursor: the zone, how its lightness compares with the picture's, and the settlement. */
function Under({ plan, cell }: { plan: Plan; cell: number }) {
  if (cell < 0) {
    return (
      <p className="m-0 text-[11.5px] text-pretty text-muted-foreground">
        Each zone goes where its ink best matches the picture, as far as Likeness lets the picture count. Labels mark the settlements, whose homes decide the schools, shops and civic buildings they get. Point at the drawing to see why a place was zoned as it is.
      </p>
    );
  }
  const label = plan.labels[plan.label[cell]];
  const zone = ZONES[label];
  const built = BUILT_ZONES.has(label);
  const tone = plan.tone[cell];
  const s = plan.settlement[cell] >= 0 ? plan.settlements[plan.settlement[cell]] : undefined;
  const row = 'flex items-center justify-between gap-2';
  return (
    <div className="grid gap-1 text-[12px]">
      <div className={row}>
        <span className="flex items-center gap-2 font-medium">
          <span aria-hidden className="size-2.5 rounded-[2px]" style={{ background: rgb(zone.colour) }} />
          {zone.name}
        </span>
        {built && <span className="readout text-[11px] text-muted-foreground">{percent(plan.level[cell] / 255)} dense</span>}
      </div>
      <p className="m-0 text-[11.5px] text-pretty text-muted-foreground">
        {zone.note}
        {built && label !== 'works' && ` ${capital(percent(plan.warmth[cell] / 255))} of roofs pitched.`}
      </p>
      <div className={row}>
        <span className="text-muted-foreground">Picture</span>
        <span className="readout flex items-center gap-1.5 text-[11px]">
          {tone === NONE ? <span className="text-muted-foreground">none here</span> : <><ToneSwatch tone={tone / 254} />{percent(tone / 254)} light</>}
        </span>
      </div>
      <div className={row}>
        <span className="text-muted-foreground">Zone</span>
        <span className="readout flex items-center gap-1.5 text-[11px]">
          <ToneSwatch tone={plan.ink[cell] / 254} />
          {percent(plan.ink[cell] / 254)} light
        </span>
      </div>
      <p className="m-0 text-[11.5px] text-pretty text-muted-foreground">
        {s
          ? `In a ${s.rank} of about ${num(s.homes)} homes${s.jobs ? ` and ${num(s.jobs)} jobs` : ''}${s.open ? ', running on past the drawing' : ''}.`
          : 'Outside any settlement.'}
      </p>
    </div>
  );
}

/**
 * The Plan view's legend, on the stage: the zones the drawing has, with their share of it, and
 * what lies under the cursor. Pointing at a zone picks it out on the drawing; clicking holds it.
 */
export function PlanLegend({ plan, pointer, sites }: { plan: Plan; pointer: PlanPointer; sites?: { shown: boolean; onShow: (on: boolean) => void } }) {
  const p = usePointed(pointer);
  const only = picked(plan, p);
  const cell = p.at ? planCell(plan, p.at[0], p.at[1]) : -1;
  return (
    <section aria-label="Plan" className="dark absolute bottom-3 left-3 flex max-h-[calc(100%-24px)] w-[248px] flex-col overflow-y-auto rounded-md border bg-background/85 px-3.5 pt-3 pb-3 text-foreground shadow-[0_16px_48px_rgb(0_0_0/0.45)] backdrop-blur-md max-[900px]:w-[232px]">
      <div className="micro flex justify-between pb-1.5 text-muted-foreground">
        <span>Zones</span>
        <span>Share</span>
      </div>
      <ul className="m-0 grid list-none gap-px p-0">
        {plan.labels.map((l, i) => plan.shares[i] > 0 && (
          <li key={l}>
            <button
              type="button"
              aria-pressed={p.held === i}
              title={`${ZONES[l].note} Click to pick it out on the drawing.`}
              className={cn(
                'flex w-full items-center gap-2 rounded-sm px-1 py-[3px] text-left text-[12.5px] outline-none hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring/60 aria-pressed:bg-foreground/15',
                only !== null && only !== i && 'opacity-45',
              )}
              onPointerEnter={() => pointer.set({ row: i })}
              onPointerLeave={() => pointer.set({ row: null })}
              onFocus={() => pointer.set({ row: i })}
              onBlur={() => pointer.set({ row: null })}
              onClick={() => pointer.set({ held: p.held === i ? null : i })}
            >
              <span aria-hidden className="size-2.5 shrink-0 rounded-[2px]" style={{ background: rgb(ZONES[l].colour) }} />
              <span className="flex-1 truncate">{ZONES[l].name}</span>
              <span className="readout text-[11px] text-muted-foreground">{plan.shares[i] < 0.005 ? '<1%' : percent(plan.shares[i])}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-2.5 border-t pt-2.5">
        <Under plan={plan} cell={cell} />
      </div>
      {sites && (
        <ToggleKey pressed={sites.shown} onPressedChange={sites.onShow} className="mt-2.5" title="Show the sites the town placed of its own accord: schools, churches, shops, parks and more">
          Show what the town placed
        </ToggleKey>
      )}
    </section>
  );
}
