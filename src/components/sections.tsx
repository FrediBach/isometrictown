import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { CheckIcon, CopyIcon, LockIcon, LockOpenIcon, ShuffleIcon, Undo2Icon, WandSparklesIcon } from 'lucide-react';
import { Segmented } from '@/components/ui/segmented';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type { LngLat } from '../geo';
import type { Locator } from '../locator';
import type { RenderResult } from '../app/renderer';
import type { PictureState } from '../app/use-picture';
import { Camera } from '../camera';
import { FORMAT, patternLabel, isDefault, MONO_INK, PRESETS, type BoolKey } from '../app/model';
import { useSettings } from '../app/settings-context';
import { useNativeChange } from '../app/use-native-change';
import { imageUnlocked } from '../app/invite';
import { harmonise, paletteSource, type Locks } from '../harmony';
import { currentPalette } from '../palettes';
import { DETAIL_LAYERS, LAYERS, PEN_COUNT, PEN_NAMES, PEN_ROLES, SHEETS, sunBearing, type LayerId, type Settings, type SheetId } from '../settings';
import { IMAGE_STYLE, STYLE_IDS, STYLES } from '../styles';
import { BoolSetting, NumberSetting } from './controls';
import { Caption, FoldingSection, Hint, KeyGrid, SliderField } from './fields';
import { ImageWell } from './image-well';
import { activeMasks, mainValue } from '../image-masks';
import { MaskPanel } from './mask-panel';
import { PinPanel, type TownSites } from './pin-panel';
import type { PinKindId, PinOutcomes } from '../image-pins';
import { InviteDialog } from './invite-dialog';
import { PANEL_GAP_MAX, PANELS_MAX } from '../panels';
import { LocatorMap } from './locator-map';
import { PalettePicker } from './palette-picker';
import { PlaceSearch } from './place-search';
import { PenDot } from './title-block';

const SEP = ' · ';

/** The presets in alphabetical order, for the dropdown. */
const TRY_PLACES = [...PRESETS].sort((a, b) => a.name.localeCompare(b.name));

type SourceSectionProps = {
  onGoTo: (center: LngLat, name: string, extra?: Partial<Settings>) => void;
  onMapMove: (center: LngLat, bearing: number) => void;
  onMapReady: (locator: Locator) => void;
  onSource: (source: Settings['source']) => void;
  picture: PictureState;
  onFile: (file: File) => void;
  /** The image-mode mask being edited, if any. */
  mask: string | null;
  onMask: (id: string | null) => void;
  /** The image-mode pin being edited, if any, and what became of each pin in the drawing on show. */
  pin: string | null;
  onPin: (id: string | null) => void;
  onAddPin?: (kind: PinKindId) => void;
  pinOutcomes?: PinOutcomes;
  townSites?: TownSites;
};

/** Where the town comes from: a place on the map, or an image it is laid out to look like. */
export function SourceSection({ onGoTo, onMapMove, onMapReady, onSource, picture, onFile, mask, onMask, pin, onPin, onAddPin, pinOutcomes, townSites }: SourceSectionProps) {
  const { set } = useSettings();
  const image = set.source === 'image';
  const [unlocked, setUnlocked] = useState(imageUnlocked);
  const [inviting, setInviting] = useState(false);
  return (
    <>
      <FoldingSection key={set.source} defaultOpen keepMounted={!image} summary={image ? set.imageName : set.place} index={1} title={image ? 'Image' : 'Place'}>
        <Segmented
          aria-label="Draw from"
          value={set.source}
          onValueChange={(v) => (v === 'image' && !unlocked ? setInviting(true) : onSource(v))}
          className="mb-3.5 flex w-full"
          items={[
            { value: 'map', label: 'Map' },
            {
              value: 'image',
              label: unlocked ? 'Image' : <>Image<LockIcon aria-hidden /></>,
              title: unlocked ? undefined : 'Image (by invitation)',
            },
          ]}
        />
        <InviteDialog
          open={inviting}
          onOpenChange={setInviting}
          onUnlock={() => {
            setUnlocked(true);
            setInviting(false);
            onSource('image');
          }}
        />
        {image
          ? <ImageSource picture={picture} onFile={onFile} />
          : <PlaceSection onGoTo={onGoTo} onMapMove={onMapMove} onMapReady={onMapReady} />}
      </FoldingSection>
      {image && <ImageSections picture={picture} mask={mask} onMask={onMask} pin={pin} onPin={onPin} onAddPin={onAddPin} pinOutcomes={pinOutcomes} townSites={townSites} />}
    </>
  );
}

function ImageSource({ picture, onFile }: Pick<SourceSectionProps, 'picture' | 'onFile'>) {
  const { set, change } = useSettings();
  const rect = new Camera(set).rect;
  return (
    <>
      <ImageWell picture={picture} rect={rect} fit={set.imageFit} focus={set.imageFocus} onFile={onFile} onFocus={(f) => change('imageFocus', f)} />
      <Segmented
        aria-label="Image fit"
        value={set.imageFit}
        onValueChange={(v) => change('imageFit', v)}
        className="mb-4 flex w-full"
        items={[
          { value: 'fill', label: 'Fill' },
          { value: 'fit', label: 'Fit' },
        ]}
      />
      <Hint className="mt-2 mb-0">The town is laid out so that, seen from a step away, it looks like the image. The image stays in this browser: links carry its settings, but not the image itself.</Hint>
    </>
  );
}

function ImageSections({ picture, mask, onMask, pin, onPin, onAddPin, pinOutcomes, townSites }: Pick<SourceSectionProps, 'picture' | 'mask' | 'onMask' | 'pin' | 'onPin' | 'onAddPin' | 'pinOutcomes' | 'townSites'>) {
  const { set, change } = useSettings();
  const count = set.imageMasks.length;
  const pins = set.imagePins.length;
  const missed = set.imagePins.filter((p) => !p.off && pinOutcomes?.[p.id] === false).length;
  const grid = mainValue(set, 'fabric');
  const pattern = patternLabel(grid);
  const display = set.fabric === 'auto' ? `${pattern} (auto)` : pattern;
  return (
    <>
      <FoldingSection index={2} title="Zoning shapes and masks" summary={`${count} ${count === 1 ? 'shape' : 'shapes'}`}>
        <MaskPanel picture={picture.picture} selected={mask} onSelect={onMask} />
      </FoldingSection>
      <FoldingSection index={3} title="Pins" summary={`${pins} ${pins === 1 ? 'pin' : 'pins'}${missed ? `, ${missed} with no room` : ''}`}>
        <NumberSetting name="imageAmenities" label="Amenities" min={0} max={2} step={0.01} hint="How many schools, churches, shops, pitches, harbours, farms and other places the town provides on its own, beside the pins. 100% is as real towns have them; at 0 the town has only what the pins ask for." />
        <PinPanel selected={pin} onSelect={onPin} onAdd={onAddPin} outcomes={pinOutcomes} town={townSites} />
      </FoldingSection>
      <FoldingSection index={4} title="Image tone" summary={`${FORMAT.likeness(set.likeness)} likeness`}>
        <NumberSetting name="imageLight" label="Brightness" min={-1} max={1} step={0.05} />
        <NumberSetting name="imageContrast" label="Contrast" min={0.5} max={2} step={0.05} />
        <NumberSetting name="imageColour" label="Colour" min={0} max={1} step={0.01} hint="How much the image’s colours count against its light and dark." />
        <NumberSetting name="likeness" label="Likeness" min={0} max={1} step={0.01} hint="Closer to the image, or more like an ordinary town." />
        <NumberSetting name="imageHatching" label="Hatching from image" min={0} max={1} step={0.01} hint="Use closer hatch lines in dark areas and wider spacing in light areas." />
        <BoolSetting name="imagePreserveSpace" label="Preserve empty space" />
        {set.imagePreserveSpace && <NumberSetting name="imageHighlight" label="Highlight cutoff" min={0} max={1} step={0.01} hint="Transparent areas stay blank. Lower the cutoff to clear light parts of the picture too." />}
      </FoldingSection>
      <FoldingSection index={5} title="Neighbourhoods and buildings" summary={`${FORMAT.imageRelief(set.imageRelief)} height from image`}>
        <NumberSetting name="imageTownBias" label="Countryside ↔ town" min={-1} max={1} step={0.01} hint="Prefer open land or built neighbourhoods where either could match the image." />
        <NumberSetting name="imageDistrictSize" label="District size" min={0.5} max={2} step={0.01} hint="Smaller districts keep a patchwork of land uses. Larger ones merge small patches into their neighbours." />
        <NumberSetting name="imageWater" label="Water preference" min={-1} max={1} step={0.01} hint="Lower it to favour dry land. Raise it to give ponds and channels a better chance." />
        <NumberSetting name="imageNeighbours" label="Neighbourhoods as in real towns" min={0} max={1} step={0.01} hint="Place districts beside each other as they lie in real towns: works on the water, suburbs out by the fields, towers among blocks and squares." />
        <NumberSetting name="imageRelief" label="Height from image" min={0} max={1} step={0.01} hint="At 0%, buildings keep their usual heights. At 100%, the darkest areas rise into towers and light areas stay low." />
        <NumberSetting name="buildingDensity" label="Building density" min={-1} max={1} step={0.01} hint="Lower it to leave more plots open. Raise it for buildings to fill more of each plot across the town." />
        <NumberSetting name="imageDensity" label="Building density from image" min={-1} max={1} step={0.01} hint="Lower density to leave more plots open, especially in light areas. Raise it to fill dark blocks and open gardens in light areas." />
        <NumberSetting name="imageFloorplans" label="House floorplans follow image lines" min={0} max={1} step={0.01} hint="Turn detached houses and shape the backs of terraced rows along nearby, sustained image edges." />
      </FoldingSection>
      <FoldingSection index={6} title="Streets" summary={display}>
        <SliderField label="Street pattern" value={grid} display={display} min={0} max={1} step={0.01}
          onChange={(v) => change('fabric', v, true)}
          hint={<>Move from organic lanes on the left to a regular grid on the right. {set.fabric !== 'auto' && <button type="button" className="underline" onClick={() => change('fabric', 'auto')}>Use style default</button>}</>}
        />
        {(grid < 1 || activeMasks(set.imageMasks).some(m => (m.values.fabric ?? 1) < 1)) && (
          <NumberSetting name="imageRoadWinding" label="Country road winding" min={0} max={1} step={0.01} hint="Shape the lanes between settlements and shore roads. At 0% they take a direct line, at 50% they ease into junctions, and at 100% they wind across open ground." />
        )}
        <NumberSetting name="imageStreetSpacing" label="Street spacing" min={0.5} max={2} step={0.01} hint="Space local streets closer together or farther apart within each type of neighbourhood." />
        <NumberSetting name="imageRoundabouts" label="More roundabouts" min={0} max={2} step={0.01} hint="At 0%, junctions become roundabouts as often as in real towns of the style. Raise it for more, still most often where busy roads meet; at 200% nearly every junction with room is one." />
        <NumberSetting name="imageContours" label="Streets follow image lines" min={0} max={1} step={0.01} hint="Trace bright lines and long outlines as streets and paths. At 0% these lines lay no routes." />
      </FoldingSection>
    </>
  );
}

function PlaceSection({ onGoTo, onMapMove, onMapReady }: Pick<SourceSectionProps, 'onGoTo' | 'onMapMove' | 'onMapReady'>) {
  const { set } = useSettings();
  return (
    <>
      <PlaceSearch onPick={(center, name) => onGoTo(center, name)} />
      <Select
        value={PRESETS.some((p) => p.name === set.place) ? set.place : ''}
        onValueChange={(name) => {
          const p = PRESETS.find((q) => q.name === name);
          if (p) onGoTo(p.center, p.name, { bearing: p.bearing, scale: p.scale });
        }}
      >
        <SelectTrigger aria-label="Places to try" className="mt-3 mb-3.5 h-9 w-full rounded-md bg-card">
          <SelectValue placeholder="Try a place…" />
        </SelectTrigger>
        <SelectContent className="rounded-md">
          {TRY_PLACES.map((p) => (
            <SelectItem key={p.name} value={p.name} className="rounded-[4px]">
              {p.name}
              <span className="text-muted-foreground">{p.country}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <LocatorMap center={set.center} bearing={set.bearing} onMove={onMapMove} onReady={onMapReady} />
      <Hint className="mt-2 mb-0">Drag the map to move. Right-drag or use the compass to turn. The red outline is the ground that lands on the sheet.</Hint>
    </>
  );
}

/** Roughly how many houses fit across the drawing area: in image mode, the finest detail the town can follow. */
function housesAcross(set: Settings): number {
  const cam = new Camera(set);
  return Math.round((cam.rect[2] - cam.rect[0]) / cam.s / 19);
}

export function ViewSection() {
  const { set } = useSettings();
  const image = set.source === 'image';
  return (
    <>
      <FoldingSection index={set.source === 'image' ? 7 : 2} title="View" key={set.source} summary={[FORMAT.bearing(set.bearing), FORMAT.tilt(set.tilt), FORMAT.scale(set.scale), ...(image && set.humanize ? [`${FORMAT.humanize(set.humanize)} humanized`] : [])].join(SEP)}>
        <NumberSetting name="bearing" label="Rotation" min={0} max={359} step={1} hint={image ? 'Turns the town under the image.' : undefined} />
        <NumberSetting name="tilt" label="Tilt" min={20} max={60} step={1} hint="How high you look from. 30° is the classic isometric look." />
        <NumberSetting name="scale" label="Scale" min={0} max={1000} step={1} hint={image ? `About ${housesAcross(set)} houses across. A smaller scale follows finer detail in the image.` : 'Bigger towns need a smaller scale. Small scales skip windows.'} />
        <NumberSetting name="heightScale" label="Building height" min={0.5} max={3} step={0.05} />
        {image && <DrawingDetail />}
      </FoldingSection>
      {!image && (
        <FoldingSection index={3} title="Drawing detail" summary={`${FORMAT.detail(set.detail)} detail${set.humanize ? SEP + FORMAT.humanize(set.humanize) + ' humanized' : ''}`}>
          <DrawingDetail />
        </FoldingSection>
      )}
    </>
  );
}

function DrawingDetail() {
  return (
    <>
      <NumberSetting name="detail" label="Detail" min={0.25} max={2} step={0.05} hint="How close the hatching and textures are, and how small a thing can be before it is left out." />
      <LayerDetail />
      <NumberSetting name="humanize" label="Humanize" min={0} max={1} step={0.01} hint="From precise linework to a loose hand sketch, with wobbly lines and imperfect starts and stops." />
    </>
  );
}

const TOWN_KEYS: [BoolKey, string][] = [
  ['windows', 'Windows'],
  ['roofHatch', 'Roof hatching'],
  ['rooftops', 'Rooftop boxes'],
  ['details', 'Roof details'],
  ['osmTags', 'OSM roof tags'],
  ['lamps', 'Street lamps'],
  ['paths', 'Footpaths'],
  ['rails', 'Railways and lifts'],
  ['water', 'Water'],
  ['parks', 'Parks'],
  ['ground', 'Fields and gardens'],
  ['markings', 'Road markings'],
  ['power', 'Power lines'],
  ['life', 'People, animals, boats, trains and aircraft'],
];

export function TownSection({ region }: { region?: RenderResult['region'] }) {
  const { set, change } = useSettings();
  const image = set.source === 'image';
  // An image has no OSM tags to read, and no country to take a style from.
  const keys = image ? TOWN_KEYS.filter(([k]) => k !== 'osmTags') : TOWN_KEYS;
  const autoStyle = image ? `Auto: ${STYLES[IMAGE_STYLE].label}` : region ? `Auto: ${STYLES[region.style].label} (${region.country})` : 'Auto, from the country';
  return (
    <FoldingSection index={set.source === 'image' ? 8 : 4} title="Town" key={set.source} summary={`${keys.filter(([k]) => set[k]).length} of ${keys.length} layers`}>
      <Caption className="mt-0">Building style</Caption>
      <Select value={set.style} onValueChange={(v) => change('style', v as Settings['style'])}>
        <SelectTrigger aria-label="Building style" className="mb-1 h-9 w-full rounded-md bg-card">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="rounded-md">
          <SelectItem value="auto" className="rounded-[4px]">
            {autoStyle}
          </SelectItem>
          {STYLE_IDS.map((id) => (
            <SelectItem key={id} value={id} className="rounded-[4px]">
              {STYLES[id].label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Hint>Roof shapes, pitches and details typical for the region. {image ? 'Auto is Central European for a town made from an image.' : 'Auto picks them from the country.'}</Hint>
      <NumberSetting name="pitched" label="Pitched roofs" min={0} max={1} step={0.01} hint="How many houses get pitched roofs, compared with what is usual for the style." />
      <NumberSetting name="trees" label="Trees" min={0} max={1} step={0.01} />
      <NumberSetting name="cars" label="Traffic" min={0} max={1} step={0.01} />
      <NumberSetting name="abandon" label="Abandonment" min={0} max={1} step={0.01} hint="From the town as it is to overgrown ruins: people leave, houses fall in, nature takes over." />
      <Caption className="mt-4">Layers</Caption>
      <KeyGrid className="mt-0">
        {keys.map(([k, label]) => (
          <BoolSetting key={k} name={k} label={label} />
        ))}
      </KeyGrid>
    </FoldingSection>
  );
}

export function LightSection() {
  const { set } = useSettings();
  return (
    <FoldingSection index={set.source === 'image' ? 9 : 5} title="Light" key={set.source} summary={set.shadows ? `Sun ${FORMAT.sunAngle(sunBearing(set))} at ${FORMAT.sunHeight(set.sunHeight)}` : 'No shadows'}>
      <KeyGrid className="mt-0 mb-4">
        <BoolSetting name="shadows" label="Shadows" />
        <BoolSetting name="shadeWalls" label="Shade walls" />
        <BoolSetting name="autoSun" label="Automatic sun" />
      </KeyGrid>
      {set.autoSun
        ? <Hint>Sun from the {set.center[1] >= 0 ? 'south-east' : 'north-east'}, fixed to the map.</Hint>
        : <NumberSetting name="sunAngle" label="Sun direction" min={0} max={359} step={1} hint="Clockwise from the top of the view. The section summary shows the compass bearing." />}
      <NumberSetting name="sunHeight" label="Sun height" min={12} max={75} step={1} hint="A low sun casts long shadows." />
    </FoldingSection>
  );
}

/** The title's text; it keeps a draft so typing doesn't redraw until the edit is committed. */
function TitleText() {
  const { set, change } = useSettings();
  const [draft, setDraft] = useState(set.titleText);
  const input = useNativeChange<HTMLInputElement>((el) => change('titleText', el.value.trim()));
  return (
    <div className="mb-3 flex h-10 items-stretch overflow-hidden rounded-md border border-input bg-card focus-within:border-foreground/40 focus-within:ring-3 focus-within:ring-ring/30">
      <span className="micro self-center pl-3">Text</span>
      <input
        ref={input}
        type="text"
        maxLength={40}
        aria-label="Title text"
        placeholder={set.place}
        className="min-w-0 flex-1 bg-transparent px-2.5 text-sm outline-none placeholder:text-muted-foreground"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    </div>
  );
}

/** The cinematic title: the place name in giant letters standing in the town. */
export function TitleSection() {
  const { set } = useSettings();
  const shown = (set.titleText || set.place).toUpperCase();
  return (
    <FoldingSection index={set.source === 'image' ? 10 : 6} title="Title" key={set.source} summary={set.title ? `${shown}${SEP}${FORMAT.titleStreet(set.titleStreet).toLowerCase()} street` : 'Off'}>
      <KeyGrid className="mt-0 mb-2">
        <BoolSetting name="title" label="Cinematic title" />
      </KeyGrid>
      <Hint>The place name in giant 3D letters standing on a long street between the buildings, like the opening shot of a film.</Hint>
      {set.title && (
        <>
          <TitleText />
          <NumberSetting name="titleSize" label="Width" min={0.2} max={1} step={0.01} hint="How much of the drawing's width the word spans." />
          <NumberSetting name="titleWeight" label="Weight" min={0.6} max={2.6} step={0.1} />
          <NumberSetting name="titleDepth" label="Depth" min={0.05} max={1.5} step={0.05} hint="How thick the letters are front to back, against their height." />
          <NumberSetting name="titleTrack" label="Spacing" min={0.4} max={4} step={0.1} />
          <NumberSetting name="titleLift" label="Float" min={0} max={1.5} step={0.05} hint="Lifts the letters off the street." />
          <Caption className="mt-4">Placing</Caption>
          <NumberSetting name="titleStreet" label="Street" min={1} max={8} step={1} hint="The best long, straight street across the view, or the next best ones." />
          <NumberSetting name="titleSlide" label="Slide" min={-1} max={1} step={0.01} hint="Along the street; facing the viewer, back and forth." />
          <NumberSetting name="titleTurn" label="Turn" min={-90} max={90} step={1} />
          <NumberSetting name="titleReveal" label="Reveal" min={0} max={1} step={0.01} hint="Brings the letters forward along the line of sight, so buildings in front stop hiding them." />
          <KeyGrid>
            <BoolSetting name="titleFront" label="Face the viewer" />
            <BoolSetting name="titleClear" label="Make room" />
            <BoolSetting name="titleShade" label="Shade sides" />
            <BoolSetting name="titleRound" label="Round letters" />
          </KeyGrid>
          <Hint className="mt-2 mb-0">Make room leaves out buildings the letters would stand in. Shade sides hatches the sides turned away from the sun.</Hint>
        </>
      )}
    </FoldingSection>
  );
}

/** Choices for how many sheets across or down a drawing is split over. */
const PANEL_CHOICES = Array.from({ length: PANELS_MAX }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));

export function SheetSection() {
  const { set, change } = useSettings();
  const several = set.panelCols * set.panelRows > 1;
  const sheets = several ? `${set.panelCols} × ${set.panelRows} ${SHEETS[set.sheet].label}` : SHEETS[set.sheet].label;
  return (
    <FoldingSection index={set.source === 'image' ? 11 : 7} title="Sheet" key={set.source} summary={[sheets, set.landscape ? 'landscape' : 'portrait', FORMAT.margin(set.margin)].join(SEP)}>
      <div className="mb-4 flex gap-2">
        <Select value={set.sheet} onValueChange={(v) => change('sheet', v as SheetId)}>
          <SelectTrigger aria-label="Sheet size" className="h-9 min-w-0 flex-1 rounded-md bg-card">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-md">
            {Object.entries(SHEETS).map(([id, s]) => (
              <SelectItem key={id} value={id} className="rounded-[4px]">
                {s.label}
                <span className="readout text-[11px] text-muted-foreground">
                  {s.size[0]} × {s.size[1]}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Segmented
          aria-label="Orientation"
          value={String(set.landscape)}
          onValueChange={(v) => change('landscape', v === 'true')}
          items={[
            { value: 'true', title: 'Landscape', label: <OrientationIcon landscape /> },
            { value: 'false', title: 'Portrait', label: <OrientationIcon /> },
          ]}
        />
      </div>
      <div className="mb-3 grid grid-cols-2 gap-3">
        {(['panelCols', 'panelRows'] as const).map((key) => (
          <div key={key}>
            <div className="mb-1 text-[13px]">{key === 'panelCols' ? 'Sheets across' : 'Sheets down'}</div>
            <Segmented aria-label={key === 'panelCols' ? 'Sheets across' : 'Sheets down'} value={String(set[key])} onValueChange={(v) => change(key, Number(v))} className="h-8 w-full" items={PANEL_CHOICES} />
          </div>
        ))}
      </div>
      {several && <NumberSetting name="panelGap" label="Gap between sheets" min={0} max={PANEL_GAP_MAX} step={1} />}
      <Hint>
        {several
          ? `The drawing is split over ${set.panelCols * set.panelRows} sheets, each printed and downloaded on its own. Hung with the gap between their edges, frames included, they make the whole again: what would fall in the margins and gaps is left out.`
          : 'Split the drawing over several sheets to print each on its own and hang them side by side.'}
      </Hint>
      <KeyGrid className="mb-3">
        <BoolSetting name="customBackground" label="Custom background" />
      </KeyGrid>
      {set.customBackground && (
        <label className="mb-3 flex items-center gap-3 text-[13px]">
          <input type="color" className="swatch" aria-label="Background colour" value={set.background} onChange={(e) => change('background', e.currentTarget.value)} />
          Background <span className="readout text-muted-foreground uppercase">{set.background}</span>
        </label>
      )}
      <Hint>Background colour is saved as SVG presentation, with no filled shape for the plotter. Off keeps the SVG transparent.</Hint>
      <NumberSetting name="margin" label="Margin" min={5} max={60} step={1} />
      <KeyGrid>
        <BoolSetting name="frame" label="Frame line" />
        <BoolSetting name="marginalia" label="Map notes" />
      </KeyGrid>
      {set.source === 'image' && set.marginalia && (
        <div className="mt-3 grid gap-2">
          <label className="grid gap-1 text-sm">
            Creator credit
            <input key={set.imageCreator} className="rounded-md border border-input bg-card px-2 py-1" maxLength={60}
              defaultValue={set.imageCreator} onBlur={(e) => change('imageCreator', e.currentTarget.value.trim())}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
          </label>
          {set.frame && <BoolSetting name="imageCoordinates" label="Frame coordinates" />}
          {set.frame && set.imageCoordinates && (['imageLatitude', 'imageLongitude'] as const).map((key) => {
            const latitude = key === 'imageLatitude';
            const limit = latitude ? 85 : 180;
            return (
              <label key={key} className="grid gap-1 text-sm">
                {latitude ? 'Centre latitude' : 'Centre longitude'} (°)
                <input key={set[key]} type="number" step="any" min={-limit} max={limit} required defaultValue={set[key]}
                  className="rounded-md border border-input bg-card px-2 py-1"
                  onBlur={(e) => {
                    const field = e.currentTarget;
                    if (field.validity.valid) change(key, field.valueAsNumber);
                    else field.value = String(set[key]);
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
              </label>
            );
          })}
        </div>
      )}
      <Hint className="mt-2 mb-0">
        Map notes letter the margin like a printed town map: title, coordinates, scale bar and north arrow. With the frame line on, a second border carries latitude and longitude ticks. A wider
        margin gives them more room.
      </Hint>
    </FoldingSection>
  );
}

function OrientationIcon({ landscape = false }: { landscape?: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      {landscape ? <rect x="1.5" y="4" width="13" height="8.5" rx="1" /> : <rect x="3.75" y="1.5" width="8.5" height="13" rx="1" />}
    </svg>
  );
}

type PensSectionProps = {
  /** Replace every pen at once. */
  onPalette: (pens: Settings['pens']) => void;
  /** Live-update one pen while its picker is open. */
  onPen: (index: number, color: string) => void;
  /** A pen edit was committed. */
  onPenCommit: () => void;
};

const UNLOCKED: Locks = Array<boolean>(PEN_COUNT).fill(false);
const HISTORY = 30;

export function PensSection({ onPalette, onPen, onPenCommit }: PensSectionProps) {
  const { set } = useSettings();
  const [locks, setLocks] = useState<Locks>(UNLOCKED);
  const [history, setHistory] = useState<Settings['pens'][]>([]);
  /** Which wheel the last harmonised set was built on, while the pens are still that set. */
  const [made, setMade] = useState<{ pens: Settings['pens']; scheme: string } | null>(null);
  /** Counts how often each pen was harmonised, so a new colour replays its entrance. */
  const [rounds, setRounds] = useState(() => Array<number>(PEN_COUNT).fill(0));
  const scheme = made && made.pens.every((c, i) => c === set.pens[i]) ? made.scheme : null;
  const paletteName = currentPalette(set.pens)?.name ?? (scheme ? `Custom · ${scheme}` : 'Custom');
  const allLocked = locks.every(Boolean);

  function replace(pens: Settings['pens']): void {
    setHistory((h) => [...h.slice(-(HISTORY - 1)), set.pens]);
    onPalette(pens);
  }

  function harmoniseUnlocked(): void {
    const next = harmonise(set.pens, locks);
    setMade(next);
    setRounds((r) => r.map((n, i) => (locks[i] ? n : n + 1)));
    replace(next.pens);
  }

  function undo(): void {
    const prev = history.at(-1);
    if (!prev) return;
    setHistory((h) => h.slice(0, -1));
    onPalette(prev);
  }

  function toggleLock(i: number, on = !locks[i]): void {
    setLocks((l) => l.map((v, j) => (j === i ? on : v)));
  }

  return (
    <FoldingSection
      index={set.source === 'image' ? 11 : 8}
      key={set.source}
      title="Pens"
      summary={
        <span className="inline-flex items-center gap-2">
          {[set.mono ? 'One pen' : paletteName, FORMAT.penWidth(set.penWidth)].join(SEP)}
          <span className="inline-flex gap-0.5">
            {(set.mono ? [MONO_INK] : set.pens).map((c, i) => (
              <PenDot key={PEN_NAMES[i]} color={c} size={9} />
            ))}
          </span>
        </span>
      }
    >
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <Caption className="mb-0">Palette</Caption>
        <span className="readout truncate text-[11px] text-muted-foreground">{paletteName}</span>
      </div>
      <PalettePicker
        pens={set.pens}
        disabled={set.mono}
        onPick={(pens) => {
          setLocks(UNLOCKED);
          replace(pens);
        }}
      />
      <Caption className="mt-4">Pens</Caption>
      <div className={cn('mb-4 transition-opacity', set.mono && 'pointer-events-none opacity-45')}>
        <ol className="m-0 list-none overflow-hidden rounded-t-md border border-input bg-card p-0">
          {set.pens.map((color, i) => (
            <li key={PEN_NAMES[i]} className="flex items-center border-b last:border-b-0 hover:bg-muted/60">
              <label title={PEN_ROLES[i]} className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-2 pl-3">
                <span className="readout w-3 text-[11px] text-muted-foreground">{i + 1}</span>
                <span key={rounds[i]} className={cn('flex', rounds[i] > 0 && 'pen-in')} style={{ '--d': `${i * 45}ms` } as CSSProperties}>
                  <PenSwatch
                    color={color}
                    label={`${PEN_NAMES[i]} pen colour`}
                    onInput={(c) => {
                      // A colour set by hand is one to keep.
                      toggleLock(i, true);
                      onPen(i, c);
                    }}
                    onCommit={onPenCommit}
                  />
                </span>
                <span className="flex min-w-0 flex-1 flex-col leading-tight">
                  <span className="text-[13px] font-medium">{PEN_NAMES[i]}</span>
                  <span className="readout text-[11px] text-muted-foreground uppercase">{color}</span>
                </span>
              </label>
              <LockKey locked={locks[i]} pen={PEN_NAMES[i]} onToggle={() => toggleLock(i)} />
            </li>
          ))}
        </ol>
        <div className="flex h-10 items-stretch gap-1 rounded-b-md border border-t-0 border-input bg-muted/40 p-1">
          <button
            type="button"
            onClick={harmoniseUnlocked}
            disabled={allLocked}
            title={allLocked ? 'Every pen is locked' : 'New colours for the unlocked pens, matched to the locked ones'}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-[4px] border border-input bg-background px-3 text-[13px] font-medium transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 active:shadow-[inset_0_1px_2px_rgb(0_0_0/0.1)] disabled:opacity-45"
          >
            <WandSparklesIcon className="size-3.5" />
            Harmonise
          </button>
          <IconKey label="Undo palette change" disabled={!history.length} onClick={undo}>
            <Undo2Icon className="size-3.5" />
          </IconKey>
          <CopyKey pens={set.pens} name={currentPalette(set.pens)?.name} />
        </div>
      </div>
      <Hint className="-mt-2 mb-4">Lock the pens you like; Harmonise matches the rest to them. A colour you pick yourself is locked for you.</Hint>
      <LayerPens />
      <NumberSetting name="penWidth" label="Pen width" min={0.1} max={1} step={0.05} hint="A broader pen spaces hatching wider and leaves out small detail sooner, so lines don't run together." />
      <NumberSetting name="speed" label="Plot speed" min={10} max={120} step={5} />
      <KeyGrid>
        <BoolSetting name="mono" label="One black pen" />
      </KeyGrid>
    </FoldingSection>
  );
}

function IconKey({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid w-8 place-items-center rounded-[4px] border border-input bg-background text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 active:shadow-[inset_0_1px_2px_rgb(0_0_0/0.1)] disabled:opacity-45 disabled:hover:bg-background"
    >
      {children}
    </button>
  );
}

function LockKey({ locked, pen, onToggle }: { locked: boolean; pen: string; onToggle: () => void }) {
  const Icon = locked ? LockIcon : LockOpenIcon;
  return (
    <button
      type="button"
      aria-pressed={locked}
      aria-label={`Lock ${pen} pen`}
      title={locked ? `${pen} is kept when harmonising` : `Keep ${pen} when harmonising`}
      onClick={onToggle}
      className={cn(
        'mr-1.5 grid size-8 place-items-center rounded-[4px] transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
        locked ? 'text-foreground' : 'text-muted-foreground/60 hover:text-foreground'
      )}
    >
      <Icon className="size-3.5" />
    </button>
  );
}

/** Copies the pens as a line for PALETTES, so a good find can become a default. */
function CopyKey({ pens, name }: { pens: Settings['pens']; name?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <IconKey
      label={copied ? 'Copied' : 'Copy palette as code'}
      onClick={() => {
        navigator.clipboard.writeText(paletteSource(pens, name)).then(
          () => setCopied(true),
          () => setCopied(false)
        );
      }}
    >
      {copied ? <CheckIcon className="size-3.5 text-foreground" /> : <CopyIcon className="size-3.5" />}
    </IconKey>
  );
}

function PenSwatch({ color, label, onInput, onCommit }: { color: string; label: string; onInput: (c: string) => void; onCommit: () => void }) {
  const ref = useNativeChange<HTMLInputElement>(onCommit);
  return <input ref={ref} type="color" className="swatch" value={color} aria-label={label} onChange={(e) => onInput(e.currentTarget.value)} />;
}

/** The seed field keeps its own draft so typing doesn't redraw until the edit is committed. */
type SeedProps = { onSeed: (seed: number) => void; onUnlock: () => void };

export function SeedSection(props: SeedProps) {
  const { set } = useSettings();
  return (
    <FoldingSection key={set.source} index={set.source === 'image' ? 12 : 9} title="Seed" summary={String(set.seed)}>
      <SeedControls {...props} />
    </FoldingSection>
  );
}

function SeedControls({ onSeed, onUnlock }: SeedProps) {
  const { set } = useSettings();
  const locked = Object.keys(set.seedLocks).length;
  const [draft, setDraft] = useState(String(set.seed));

  function apply(seed: number): void {
    setDraft(String(seed));
    onSeed(seed);
  }

  const input = useNativeChange<HTMLInputElement>((el) => {
    const v = Math.round(Number(el.value));
    apply(Number.isFinite(v) && v > 0 ? v : 1);
  });

  return (
    <>
      <div className="flex h-10 items-stretch overflow-hidden rounded-md border border-input bg-card focus-within:border-foreground/40 focus-within:ring-3 focus-within:ring-ring/30">
        <span className="micro self-center pl-3">No.</span>
        <input
          ref={input}
          type="number"
          min={1}
          max={99999}
          step={1}
          aria-label="Seed"
          className="readout min-w-0 flex-1 bg-transparent px-2 text-[14px] outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <button
          type="button"
          onClick={() => apply(1 + Math.floor(Math.random() * 99999))}
          className="m-1 flex items-center gap-1.5 rounded-[4px] border border-input bg-background px-3 text-[13px] font-medium transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 active:shadow-[inset_0_1px_2px_rgb(0_0_0/0.1)]"
        >
          <ShuffleIcon className="size-3.5" />
          Shuffle
        </button>
      </div>
      <Hint className="mt-2 mb-0">Picks which houses get pitched roofs and where trees and cars go. Click a building in the preview to try another look for it; it keeps that look through shuffles until you unlock it.</Hint>
      {locked > 0 && (
        <p className="mt-2 mb-0 flex items-baseline justify-between gap-3 text-[12px]">
          <span className="readout text-muted-foreground">{locked.toLocaleString('en')} {locked === 1 ? 'building' : 'buildings'} locked</span>
          <button type="button" className="underline underline-offset-4" onClick={onUnlock}>Unlock all</button>
        </p>
      )}
    </>
  );
}

/** Puts every setting back to its default, keeping the place, after asking once. */
export function ResetSettings({ onReset }: { onReset: () => void }) {
  const { set } = useSettings();
  const [asking, setAsking] = useState(false);
  const clean = isDefault(set);
  return (
    <p className="mt-0 mb-0 flex min-h-12 items-center justify-between gap-3 border-t text-[12px]">
      {asking && !clean ? (
        <>
          <span className="text-muted-foreground">Reset every setting? The place stays.</span>
          <span className="flex gap-3">
            <button type="button" className="underline underline-offset-4" onClick={() => setAsking(false)}>Cancel</button>
            <button
              type="button"
              className="font-medium text-destructive underline underline-offset-4"
              onClick={() => {
                setAsking(false);
                onReset();
              }}
            >
              Reset
            </button>
          </span>
        </>
      ) : (
        <>
          <span className="text-muted-foreground">{clean ? 'All settings are at their defaults.' : 'Some settings differ from the defaults.'}</span>
          <button type="button" disabled={clean} className="underline underline-offset-4 disabled:no-underline disabled:opacity-40" onClick={() => setAsking(true)}>
            Reset to defaults
          </button>
        </>
      )}
    </p>
  );
}

/** Detail settings a feature can be given instead of the drawing's. */
const DETAIL_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

/** Optional per-feature Detail, so one layer can be sparse while another is rich. */
function LayerDetail() {
  const { set, change } = useSettings();
  return (
    <div className="mb-4">
      <KeyGrid>
        <BoolSetting name="customLayerDetail" label="Custom layer detail" />
      </KeyGrid>
      {set.customLayerDetail && (
        <>
          <Hint>Give a feature its own Detail, or let it follow the slider above. Details on buildings follow the building unless set apart.</Hint>
          <fieldset className="space-y-2">
            <legend className="sr-only">Layer detail</legend>
            {DETAIL_LAYERS.map((layer) => {
              const label = LAYERS[layer];
              return (
                <div key={layer} className="grid grid-cols-[1fr_150px] items-center gap-2">
                  <span className="text-[12px]">{label}</span>
                  <Select value={String(set.layerDetail[layer] ?? 'default')} onValueChange={(value) => {
                    const next = { ...set.layerDetail };
                    if (value === 'default') delete next[layer];
                    else next[layer] = Number(value);
                    change('layerDetail', next);
                  }}>
                    <SelectTrigger aria-label={`${label} detail`} className="h-8 w-full bg-card"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="default">Default</SelectItem>
                      {DETAIL_STEPS.map((v) => (
                        <SelectItem key={v} value={String(v)}><span className="readout">{FORMAT.detail(v)}</span></SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              );
            })}
            <button type="button" className="text-[12px] underline underline-offset-4" onClick={() => change('layerDetail', {})}>Reset detail</button>
          </fieldset>
        </>
      )}
    </div>
  );
}

/** Optional assignments keep the five physical pens and their plot order. */
function LayerPens() {
  const { set, change } = useSettings();
  return (
    <div className="mb-4">
      <KeyGrid>
        <BoolSetting name="customLayerPens" label="Custom layer pens" />
      </KeyGrid>
      {set.customLayerPens && (
        <>
          <Hint>Choose a pen for each feature, or keep its default mix. Assignments redraw the scene. One black pen overrides all assignments.</Hint>
          <fieldset disabled={set.mono} className="space-y-2 disabled:opacity-45">
            <legend className="sr-only">Layer pen assignments</legend>
            {(Object.entries(LAYERS) as [LayerId, string][]).map(([layer, label]) => (
              <div key={layer} className="grid grid-cols-[1fr_150px] items-center gap-2">
                <span className="text-[12px]">{label}</span>
                <Select disabled={set.mono} value={String(set.layerPens[layer] ?? 'default')} onValueChange={(value) => {
                  const next = { ...set.layerPens };
                  if (value === 'default') delete next[layer];
                  else next[layer] = Number(value);
                  change('layerPens', next);
                }}>
                  <SelectTrigger aria-label={`${label} pen`} className="h-8 w-full bg-card"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="default">Default</SelectItem>
                    {PEN_NAMES.map((name, i) => (
                      <SelectItem key={name} value={String(i)}><PenDot color={set.pens[i]} size={9} />{i + 1} {name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ))}
            <button type="button" className="text-[12px] underline underline-offset-4" onClick={() => change('layerPens', {})}>Reset assignments</button>
          </fieldset>
        </>
      )}
    </div>
  );
}
