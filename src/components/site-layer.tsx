import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { toSheet, type Placed } from '../image-fit';
import { PIN_KINDS, type TownSite } from '../image-pins';
import { PIN_ICONS } from './pin-icons';

/** What showing the town's own sites over the preview needs: the sites, the one selected, and where the picture lies on the sheet. */
export type SiteMarkers = {
  sites: TownSite[];
  selected: number | null;
  placed: Placed;
  picture: { w: number; h: number };
  onSelect: (i: number | null) => void;
};

/** A marker's radius on screen, px, and its icon's size: smaller than a pin's, as these are only shown. */
const BADGE = 7;
const ICON = 9;

/**
 * The town's own sites over the preview, as faint symbols, so you can see what it placed of its
 * own accord. The selected one shows in the signal colour. Click a symbol to select it, and the
 * pin panel offers to pin it.
 */
export function SiteLayer({ sites, selected, placed, picture, onSelect, sheet }: SiteMarkers & { sheet: [number, number] }) {
  const svg = useRef<SVGSVGElement>(null);
  const [mmPx, setMmPx] = useState(0.25);

  // Symbols keep their size on screen, whatever the zoom.
  useLayoutEffect(() => {
    const el = svg.current!;
    const measure = () => setMmPx(sheet[0] / Math.max(1, el.clientWidth));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [sheet]);

  const key = (e: KeyboardEvent<SVGGElement>, i: number) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onSelect(null);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect(i === selected ? null : i);
    }
  };

  const R = BADGE * mmPx;
  const I = ICON * mmPx;
  // The selected one last, so it lies on top.
  const order = sites.map((_, i) => i).sort((a, b) => Number(a === selected) - Number(b === selected));
  return (
    <svg
      ref={svg}
      aria-label="Sites the town placed of its own accord"
      viewBox={`0 0 ${sheet[0]} ${sheet[1]}`}
      preserveAspectRatio="none"
      data-no-pick
      className="pointer-events-none absolute inset-0 size-full touch-none select-none"
    >
      {order.map((i) => {
        const s = sites[i];
        const [x, y] = toSheet(placed, s.x * picture.w, s.y * picture.h);
        const on = i === selected;
        const Icon = PIN_ICONS[s.kind];
        const name = PIN_KINDS[s.kind].label;
        return (
          <g
            key={i}
            role="button"
            tabIndex={0}
            aria-label={`${name}, placed by the town. Enter to select it.`}
            aria-pressed={on}
            opacity={on ? 1 : 0.55}
            className="pointer-events-auto cursor-pointer outline-none focus-visible:[&>circle]:stroke-ring"
            onClick={() => onSelect(on ? null : i)}
            onKeyDown={(e) => key(e, i)}
          >
            <title>{`${name}, placed by the town. Click to select it, then pin it from the panel.`}</title>
            <circle cx={x} cy={y} r={R} className={on ? 'fill-paper stroke-signal' : 'fill-paper stroke-muted-foreground'} strokeWidth={on ? 1.5 : 1} vectorEffect="non-scaling-stroke" />
            <Icon x={x - I / 2} y={y - I / 2} width={I} height={I} strokeWidth={2} className={on ? 'text-signal' : 'text-muted-foreground'} aria-hidden />
          </g>
        );
      })}
    </svg>
  );
}
