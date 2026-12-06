import { useId, useState } from 'react';
import { ChevronDownIcon, EyeIcon, EyeOffIcon, ShuffleIcon, Trash2Icon } from 'lucide-react';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { ToggleKey } from '@/components/ui/toggle-key';
import { cn } from '@/lib/utils';
import { useSettings } from '../app/settings-context';
import { useNativeChange } from '../app/use-native-change';
import { isGround, pinName, PIN_GROUPS, PIN_KINDS, PIN_FEATHER_MAX, PIN_RADIUS, PINS_MAX, SEED_MAX, TOWN_SITE_KINDS, type ImagePin, type PinKindId, type PinOutcomes, type TownSite } from '../image-pins';
import { Hint } from './fields';
import { PIN_ICONS } from './pin-icons';

const TEXT_BUTTON = 'rounded-sm text-[12px] underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40';
const ICON_BUTTON = 'grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-3.5';

/** What became of a pin in the drawing on show, in a word. */
function outcome(pin: ImagePin, outcomes: PinOutcomes | undefined): { text: string; missed: boolean } {
  if (pin.off) return { text: 'hidden', missed: false };
  const made = outcomes?.[pin.id];
  if (made === undefined) return { text: '…', missed: false };
  return made ? { text: 'in the town', missed: false } : { text: 'no room', missed: true };
}

type Props = {
  onAdd?: (kind: PinKindId) => void;
  /** The pin being edited, if any. */
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** What became of each pin in the drawing on show. */
  outcomes?: PinOutcomes;
  /** The town's own sites in the drawing on show, which one is selected, and whether they show over the preview. */
  town?: TownSites;
};

/** The town's own sites, for the panel to list and pin. */
export type TownSites = {
  sites: TownSite[];
  selected: number | null;
  onSelect: (i: number | null) => void;
  shown: boolean;
  onShow: (on: boolean) => void;
  onPin: (site: TownSite) => void;
};

/**
 * Things from the catalogue pinned to the picture, which the town is laid out round: a list to
 * pick, hide and remove them, a menu to add one of each kind, and the settings of the pin being
 * edited. Pins are dragged over the preview.
 */
export function PinPanel({ selected, onSelect, onAdd, outcomes, town }: Props) {
  const { set, change } = useSettings();
  const pins = set.imagePins;
  const pin = pins.find((p) => p.id === selected);
  const update = (p: ImagePin, fromSlider = false) => change('imagePins', pins.map((o) => (o.id === p.id ? p : o)), fromSlider);

  function remove(id: string): void {
    change('imagePins', pins.filter((p) => p.id !== id));
    if (id === selected) onSelect(null);
  }

  return (
    <div>
      {pins.length > 0 && (
        <ul className="m-0 mb-2 list-none border-t p-0">
          {pins.map((p) => {
            const on = p.id === selected;
            const Icon = PIN_ICONS[p.kind];
            const name = pinName(p, pins);
            const o = outcome(p, outcomes);
            return (
              <li key={p.id} className={cn('flex items-center gap-1 border-b py-1', on && 'bg-muted/60')}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => onSelect(on ? null : p.id)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 rounded-sm px-1.5 py-1 text-left text-[13px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <Icon aria-hidden className={cn('size-3.5 shrink-0', on ? 'text-signal' : 'text-muted-foreground')} />
                  <span className={cn('truncate', p.off && 'text-muted-foreground line-through')}>{name}</span>
                  <span className={cn('readout ml-auto shrink-0 text-[11px]', o.missed ? 'text-destructive' : 'text-muted-foreground')}>{o.text}</span>
                </button>
                <button type="button" className={ICON_BUTTON} aria-label={p.off ? `Show ${name}` : `Hide ${name}`} title={p.off ? 'Put back in the drawing' : 'Leave out of the drawing'} onClick={() => update({ ...p, off: !p.off })}>
                  {p.off ? <EyeOffIcon /> : <EyeIcon />}
                </button>
                <button type="button" className={ICON_BUTTON} aria-label={`Remove ${name}`} title="Remove" onClick={() => remove(p.id)}>
                  <Trash2Icon />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Select value="" onValueChange={(v) => onAdd?.(v as PinKindId)} disabled={!onAdd}>
        <SelectTrigger aria-label="Add a pin" className="h-8 w-full bg-card">
          <SelectValue placeholder="Add a pin…" />
        </SelectTrigger>
        <SelectContent>
          {PIN_GROUPS.map((g) => (
            <SelectGroup key={g.caption}>
              <SelectLabel>{g.caption}</SelectLabel>
              {g.kinds.map((k) => {
                const Icon = PIN_ICONS[k];
                return (
                  <SelectItem key={k} value={k}>
                    <Icon aria-hidden />
                    {PIN_KINDS[k].label}
                  </SelectItem>
                );
              })}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
      {!pin && (
        <Hint className="mt-2">
          {pins.length
            ? 'Pick a pin to show it on the preview and edit it.'
            : 'Pin things from the catalogue to the picture, and the town is laid out round them: a church on the lot nearest its pin, a park on the ground under its circle. Where nothing near a pin has room, it is left out and marked no room.'}
        </Hint>
      )}
      {pin && <PinSettings key={pin.id} pin={pin} name={pinName(pin, pins)} made={pin.off ? undefined : outcomes?.[pin.id]} update={update} onDone={() => onSelect(null)} />}
      {town && <TownSiteList {...town} full={pins.length >= PINS_MAX} />}
    </div>
  );
}

/**
 * What the town placed of its own accord in the drawing on show, by kind (§10 of
 * docs/plans/image-auto-placement.md): a key shows them over the preview as faint symbols; pick
 * one, here or on the preview, and Pin it keeps it where it is whatever else changes.
 */
function TownSiteList({ sites, selected, onSelect, shown, onShow, onPin, full }: TownSites & { full: boolean }) {
  const [open, setOpen] = useState<PinKindId | null>(null);
  const chosen = selected === null ? undefined : sites[selected];
  // The kind of the selected site is open, wherever it was picked.
  const unfolded = chosen?.kind ?? open;
  const kinds = TOWN_SITE_KINDS.filter((k) => sites.some((s) => s.kind === k));
  return (
    <div className="mt-4">
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-semibold">Placed by the town</span>
        <span className="readout text-[11px] text-muted-foreground">{sites.length} {sites.length === 1 ? 'site' : 'sites'}</span>
      </div>
      <ToggleKey pressed={shown} onPressedChange={onShow}>Show on the preview</ToggleKey>
      {kinds.length > 0 && (
        <ul className="m-0 mt-2 list-none border-t p-0">
          {kinds.map((k) => {
            const Icon = PIN_ICONS[k];
            const mine = sites.map((s, i) => [s, i] as const).filter(([s]) => s.kind === k);
            const expanded = unfolded === k;
            return (
              <li key={k} className="border-b">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => {
                    setOpen(expanded ? null : k);
                    if (chosen) onSelect(null);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-sm px-1.5 py-1.5 text-left text-[13px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{PIN_KINDS[k].label}</span>
                  <span className="readout ml-auto shrink-0 text-[11px] text-muted-foreground">{mine.length}</span>
                  <ChevronDownIcon aria-hidden className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', expanded && 'rotate-180')} />
                </button>
                {expanded && (
                  <ul className="m-0 mb-1 list-none p-0 pl-6">
                    {mine.map(([s, i], n) => {
                      const on = i === selected;
                      return (
                        <li key={i} className={cn('flex items-center gap-1 rounded-sm', on && 'bg-muted/60')}>
                          <button
                            type="button"
                            aria-pressed={on}
                            onClick={() => onSelect(on ? null : i)}
                            className="flex min-w-0 flex-1 items-center gap-2 rounded-sm px-1.5 py-1 text-left text-[12px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                          >
                            <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full ring-1', on ? 'bg-signal ring-signal' : 'ring-input')} />
                            <span className="truncate">{`${PIN_KINDS[k].label} ${n + 1}`}</span>
                          </button>
                          {on && (
                            <button type="button" className={cn(TEXT_BUTTON, 'mr-1.5 text-foreground')} disabled={full} title={full ? `There are already ${PINS_MAX} pins` : undefined} onClick={() => onPin(s)}>
                              Pin it
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Hint className="mt-2">
        {sites.length
          ? 'The town’s own schools, churches, pitches and shops, as Amenities sets them. Pick one, here or over the preview, and pin it to keep it where it stands whatever else you change.'
          : 'At this Amenities the town adds nothing of its own beside the pins.'}
      </Hint>
    </div>
  );
}

type PinSettingsProps = { pin: ImagePin; name: string; made: boolean | undefined; update: (p: ImagePin, fromSlider?: boolean) => void; onDone: () => void };

/** What the pin being edited makes, whether the town could make it, and the size of a ground pin's circle. */
function PinSettings({ pin, name, made, update, onDone }: PinSettingsProps) {
  const kind = PIN_KINDS[pin.kind];
  return (
    <div className="mt-3 rounded-md border bg-card/60 px-3 pt-2.5 pb-1">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-semibold">{name}</span>
        <button type="button" className={cn(TEXT_BUTTON, 'text-foreground')} onClick={onDone}>
          Done
        </button>
      </div>
      <Hint className="mt-0">{kind.note}</Hint>
      {made === false && (
        <Hint className="text-destructive" role="status">
          {kind.hint ?? (isGround(pin.kind) ? 'Try moving the circle onto clear ground in the drawing or adjusting its size.' : 'Move the pin near a street with a suitable building or a free plot.')}
        </Hint>
      )}
      {isGround(pin.kind) && (
        <>
          <Dial label="Size" value={pin.r} min={PIN_RADIUS[0]} max={PIN_RADIUS[1]} display={`${Math.round(pin.r * 100)}%`} hint="The circle’s radius, as a share of the picture’s shorter side." onChange={(r) => update({ ...pin, r }, true)} />
          <Dial label="Feather" value={pin.feather} min={0} max={PIN_FEATHER_MAX} display={`${Math.round((pin.feather / PIN_FEATHER_MAX) * 100)}%`} hint="A soft edge across the circle. Inside it the ground is held; across it the hold fades, and the picture shapes the edge." onChange={(feather) => update({ ...pin, feather }, true)} />
        </>
      )}
      {pin.kind === 'seed' && <SeedField seed={pin.seed ?? 1} onChange={(seed) => update({ ...pin, seed })} />}
      <Hint className="mt-0">Click the drawing or drag the symbol to move the pin. The arrow keys nudge it. Press Done to finish.</Hint>
    </div>
  );
}

/** A seed pin's number, typed in or shuffled. */
function SeedField({ seed, onChange }: { seed: number; onChange: (seed: number) => void }) {
  const [draft, setDraft] = useState(String(seed));
  const apply = (v: number) => {
    setDraft(String(v));
    onChange(v);
  };
  const input = useNativeChange<HTMLInputElement>((el) => {
    const v = Math.round(Number(el.value));
    apply(Number.isFinite(v) && v > 0 ? Math.min(SEED_MAX, v) : 1);
  });
  return (
    <div className="mb-2.5 flex h-9 items-stretch overflow-hidden rounded-md border border-input bg-card focus-within:border-foreground/40 focus-within:ring-3 focus-within:ring-ring/30">
      <span className="micro self-center pl-3">No.</span>
      <input
        ref={input}
        type="number"
        min={1}
        max={SEED_MAX}
        step={1}
        aria-label="Pin seed"
        className="readout min-w-0 flex-1 bg-transparent px-2 text-[14px] outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      <button
        type="button"
        onClick={() => apply(1 + Math.floor(Math.random() * SEED_MAX))}
        className="m-1 flex items-center gap-1.5 rounded-[4px] border border-input bg-background px-2.5 text-[13px] font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <ShuffleIcon className="size-3.5" />
        Shuffle
      </button>
    </div>
  );
}

type DialProps = { label: string; value: number; min: number; max: number; display: string; hint: string; onChange: (v: number) => void };

/** A slider in the pin's card, with its readout and a note under it. */
function Dial({ label, value, min, max, display, hint, onChange }: DialProps) {
  const id = useId();
  return (
    <div className="mb-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <span id={id} className="text-[13px]">
          {label}
        </span>
        <output className="readout text-foreground">{display}</output>
      </div>
      <Slider className="mt-0.5" aria-labelledby={id} value={[value]} min={min} max={max} step={0.005} onValueChange={([v]) => onChange(v)} />
      <Hint className="mt-1">{hint}</Hint>
    </div>
  );
}
