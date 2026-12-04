import {
  BusFrontIcon, ChurchIcon, CircleDotIcon, CitrusIcon, EllipsisVerticalIcon, FlameIcon, Flower2Icon,
  FootprintsIcon, FuelIcon, GrapeIcon, Grid2x2Icon, HospitalIcon, LandmarkIcon, RefreshCcwIcon,
  RouteIcon, SchoolIcon, SproutIcon, StoreIcon, TentIcon, ToyBrickIcon, TreePineIcon, TreesIcon,
  UmbrellaIcon, VolleyballIcon, WavesIcon, WheatIcon,
} from 'lucide-react';
import type { PinKindId } from '../image-pins';

/** The symbol each kind of pin shows in the panel and over the preview. */
export const PIN_ICONS: Record<PinKindId, typeof ChurchIcon> = {
  worship: ChurchIcon,
  townhall: LandmarkIcon,
  school: SchoolIcon,
  hospital: HospitalIcon,
  fire: FlameIcon,
  roundabout: RefreshCcwIcon,
  signals: EllipsisVerticalIcon,
  crossing: FootprintsIcon,
  bus: BusFrontIcon,
  fuel: FuelIcon,
  shop: StoreIcon,
  playground: ToyBrickIcon,
  tennis: CircleDotIcon,
  basketball: VolleyballIcon,
  track: RouteIcon,
  campsite: TentIcon,
  park: TreesIcon,
  wood: TreePineIcon,
  water: WavesIcon,
  square: Grid2x2Icon,
  field: WheatIcon,
  orchard: CitrusIcon,
  vineyard: GrapeIcon,
  meadow: Flower2Icon,
  sand: UmbrellaIcon,
  allotments: SproutIcon,
};
