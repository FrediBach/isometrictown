# Auto-placement in image mode: plan

**Status (2026-12-05):** S0 (plumbing), S1 (homes and settlements), S3 (the picture), S4 (civic buildings), S5 (recreation), S6 (streets and shops), S7 (monuments and keeps), S8 (ground) and S9 (interface) are built, with the hand estimates of §3.4 and §9. S10 (§17) adds five kinds from the catalogue as pins and as the town's own: farms, quarries, harbours, the village station and factory chimneys. S11 (§18) adds ferries and airfields, and barns behind the houses of farm villages, which brings the pin kinds to 43. S2 (the amenity lab), which needs one Overpass query per place, is what remains: it would replace the hand estimates with learnt ones. Decisions 1 and 2 of §14 are settled: existing drawings may change, as long as Amenities covers the full range, from nothing but pins at 0 to about eight times real towns at 200%. The other decisions still assume their recommendation.

**Notes from S11 (airfields, ferries and village barns, §17.1 and §18).**
- *Airfields* (`Airfields` in `src/image-airfields.ts`, at the sites stage after the harbours, so Amenities sets them). An airfield is a runway of 550, 700 or 900 m (900 m and over a public field's, 30 m wide and paved; shorter a private strip, 22 m), a taxiway from its middle or a quarter of the way along to an apron of 90 × 32 m, two or three hangars behind it (tagged `industrial`, gabled), a service road from the apron's end to the nearest street within 800 m, and an airfield label (`town.airports`), which the renderer's `aviation()` reads for its light aircraft and, at gliding sites, gliders. Its ground reaches 60 m past the runway's ends, 50 m to the far side and 90 m to the apron's. That ground must be field or meadow in the land plan, clear of everything but farm tracks (which stop at its edge) and the parcels it clears (whole farm parcels go; a larger meadow takes it as a hole); the runway may run off the drawing, as mapped ones do, but its middle and the apron show. The runway and apron's ground is an `airfield` land use, held like a reserved site; the renderer counts it as town land, so no open-country texture or trees fall on it, and its hangars get no silos. The town's own: settlements of small-town rank or more call for one per `AIRFIELD_HOMES` of their homes on the sheet (North American and Australian 8,000; Nordic 20,000; French 25,000; British, central, Alpine and arid 30,000; Dutch, Mediterranean and tropical 40,000; eastern 50,000; East Asian 100,000), times Amenities, by the seed for the fraction (salt 14260), on a map-fixed 150 m grid of open ground at least 400 m from built land (its whole ground 150 m), 4 km apart, leaning to where the picture is pale (Likeness × (tone − 0.5)), with the longest runway that fits in one of six directions (salts 14264–14268). A share of the strips are gliding sites (`GLIDING`: central half, Alpine 40%, British, Nordic, Dutch, French and eastern 30%, others 10%). A pin tries middles out to its reach and 300 m beyond, longest runway first, and may come within 40 m of the town. On the disc at 1:8000 (a village in wide meadow), the North American style has a private strip and the central at 200% a public field; the East Asian none, and none at Amenities 0. The other test pictures have no stretch of open fields that large: the gradient's pale side is park, wood and water, the stripes are built over.
- *Ferries* (`ferryLandings()`): a ferry pin takes the water it stands in, or whose bank comes nearest within its reach, and the first crossing between facing banks (as before: 120–900 m, distinct streets, open water 12 m wide) whose line passes within its reach; a pin on the water in the middle of a lake gets a crossing through it. Bodies with a pinned ferry get no other. The town's own ferries now cross only where no road or rail bridge stands within 1 km of the crossing's middle (`BRIDGE_GAP`); none of the test drawings changed by it. Ferries are listed among the town's sites, at their first landing.
- *Village barns* (`villageBarns()` in `src/image-works.ts`, after the buildings): in villages, and at half the share in small towns, a street side decides (salts 14270, 14271, keyed on the street) whether its houses and terraces are farmhouses, at `VILLAGE_BARNS` (eastern 45%, central 40%, French 30%, Mediterranean, arid and East Asian 25%, tropical 20%, Alpine 10%, British, Dutch and Nordic 5%) times Amenities. Each then has a barn across the back of its yard, 6 m behind the house, as long as its frontage (10–20 m) and 8–11 m deep, where it keeps clear of every other building, garden pools and open ground, so neighbouring barns make a range behind the houses. They are tagged `farm_auxiliary` (classified as farm buildings, not listed as farms). Image villages cut shallow lots and few blocks with open middles, so barns hang off the houses rather than the lots. The disc at 1:2500 has 19 in the central style and 3 in the British.
- *Results.* Likeness lab against S10: mean 50.8 → 50.8, *follows* 0.725 → 0.725; the disc at 1:2500 +0.6 and the logo at 1:5000 +0.7 from village barns, nothing below −0.05. Goldens: disc 0.44 → 0.453 (14 barns), bands +1 barn (0.404 either way), the rest unchanged; map goldens byte-identical, and the LOD lab's places unchanged at every scale. React Doctor: 60, 151 warnings. Close-ups: airfields on the disc's meadow at 1:8000 (runway with its markings, apron with aircraft, hangars, the road into the village), a pinned ferry across a pinned lake at 1:2500, the astronaut's river ferry at 1:8000, and the barns in the disc's village at 1:2500.
- *Not done yet:* hard runways with a parallel taxiway at the largest towns' airports, ferries for cars with slipways, barns on farmsteads out in the fields beside the house they lack, and helipads on the ground.

**Notes from S10 (places of work and transport, §17).**
- *Pins.* Five kinds, under a new **Work and transport** group: *Railway station* (`station`, layout stage, `platforms`), *Harbour* (`harbour`, site stage, `moorings`), *Factory chimney* (`chimney`, build stage, `stacks`), *Quarry* (`quarry`, layout stage, `quarries`, starting at a selected meadow pin) and *Farm* (`farm`, build stage, `farmyards`). Each reports by id. All five are listed among the town's own sites (`TOWN_SITE_KINDS`, `sitesOf()`), so Pin it works for them; chimneys only where `LOD.stack` shows them.
- *Farms* (`farmsteads()` in `src/image-works.ts`, replacing `fieldBarns()` and its 45% roll, salt 14752, now retired). The town counts the field and meadow on the sheet and puts up one farmstead for each `FARM_HA` of it (Dutch 35 ha, Alpine 40, British 55, Nordic and East Asian 60, central 65, French 70, eastern 80, Mediterranean 90, tropical 100, North American 110, Australian 300, arid 400; others 80), times Amenities. In the nucleated styles (central, eastern, French, Mediterranean, arid, East Asian, tropical) farmers live in the village, which image villages don't show, so the farms stand in a belt of barns within 300 m of a village of village rank or more, 90 m apart; in the others they keep 200 m off the town and stand 0.6 times the side of their land apart. Where the picture is dark the value rises by Likeness × (0.5 − tone), half the keeps' weight, as a barn is a small mark. The placer is the old one, so the barn, its yard and the salts for side and setback (14753, 14754) are unchanged; a pin tries the road or track points nearest it, its own side first, within its reach. On the stripes at 1:8000 the old roll made 58 barns (central style) and 64 (British); now 7 and 8, and 54 and 64 at Amenities 200%. On the disc at 1:8000, a village in wide meadow, every central farm stands within 75 m of the village and 8 of 13 British ones more than 200 m out (mean 400 m).
- *Factory chimneys* (`chimneyStacks()`). Image mode now decides each works hall's stack (`Building.stack`): a pin puts one on the hall of 400 m² or more nearest it; the town on the style's share of halls of 1,500 m² or more (`STACK_SHARE`: British and eastern 35%, central 30%, Nordic, French and East Asian 25%, Dutch and North American 20%, Alpine and Mediterranean 15%, Australian 12%, arid and tropical 10%; others the renderer's 22%), times Amenities (salt 14250). Every other hall gets `stack: false`. The renderer's `chimneys()` follows the flag and tries the hall's other end for a chosen stack; map buildings have none, so they roll as before.
- *Harbours* (`Shores` in `src/image-harbours.ts`, at the start of the sites stage). Open water of a hectare or more, walked every 8 m on the sheet. A harbour needs a street within 45 m of the quay (a pin with none that near takes a path of up to 250 m), then lays one to three jetties of 16–30 m out from the shore, perpendicular to it and 24 m apart, each leaving open water at least its own length beyond it, joined by a quay 3 m behind the shore; a `harbor` point marks it. Pins take the shore nearest them. The town's own: each settlement of village rank or more within 150 m of such water has `HARBOUR_RANK` (village 0.35, small town 0.6, town 0.9, city 1.4) × the style's readiness (`HARBOUR_STYLE`: Nordic 1.4, Dutch and Mediterranean 1.3, British 1.2, Alpine and Australian 1.1, central 0.8, eastern 0.6, arid 0.5; others 1) × Amenities, at the shore nearest its core, 1.5 km apart (salts 14245–14249), leaning where the picture is dark. Jetties carry `Way.berths`, and the renderer's `moorings()` lays boats alongside them, both sides, 8.5 m apart, clear of the shore (salts 2140–2143); a small image lake now takes moored boats near a harbour. The footway down to the quay is a gate, so `crossingsAt()` may put a zebra where it meets the street.
- *Quarries* (`rockSites()`): a pin's pit is cut beside the road or track nearest it, the largest of three sizes that fits; with none within reach, in open meadow near the pin with a track of its own to the nearest road or track within 600 m. A pinned pit may stand where the picture is pale; the town's own still keep off blank paper. The town's own pits keep 500 m from a pinned one, and otherwise come as in S8.
- *The station* (`villageRailway()`): a pin takes the frontages within its reach in place of those within 350 m of the main core, and the distance from it costs four times what the core's did. The first pin that finds a site takes the line's one station; where none does, the town lays its own as before. The town's own line doesn't follow Amenities: the railway belongs to the street plan, and its stage doesn't redo with the slider.
- *Results.* Likeness lab against S9: mean 50.6 → 50.8, *follows* 0.723 → 0.725. The disc gains most (+2.0 at 1:1000, +0.9 at 1:2500, +0.5 beyond) and the stripes +0.5 to +0.7, from fewer barns on pale meadow; the astronaut at 1:1000 loses 0.4 to a harbour of three jetties, the gradient and the landscape at 1:2500 0.1. Goldens: gradient 0.667 → 0.663 (a harbour on its river), disc 0.425 → 0.44, stripes 0.498 → 0.504, cross 0.726 → 0.728 (barns gone), the rest unchanged. The LOD lab's places are unchanged at every scale, and map goldens are byte-identical. React Doctor: 60, 151 warnings. Close-ups: the harbour's jetties with boats alongside at 1:1000 and 1:2500, a central-style barn by the village at 1:8000, a stack at the end of a hall at 1:8000, a pinned pit beside a road at 1:2500.
- *Not checked:* the new group and symbols in the browser (they come from `PIN_GROUPS` and `PIN_ICONS`, which the type checker holds complete), touch, and harbours on a sea coast (no test picture has one).
- *Not done yet:* farmyards among the houses of nucleated villages (the belt stands in for them), a farmhouse beside the barn, a picture cue for chimneys (a thin dark upright above a hall), marinas with pontoons, harbour walls on the sea, a second stop on the village line, and the lab's rates (S2).

**Notes from S9.**
- *What the town placed.* `imageScene()` returns the town's own sites (`Scene.sites`): each kind of `TOWN_SITE_KINDS` (the facilities Amenities sets, not crossings or lights) from `sitesOf()`, less those within a pin's reach of a pin of the same kind, as fractions of the picture, on the sheet only, numbered top to bottom. Kinds with small marks (shops, bus shelters, playgrounds, fountains and statues, pitches and courts by their length, petrol stations) are listed only where the renderer's level-of-detail rule draws them (`SITE_MARKS` in `image.ts`), so no marker points at nothing: at 1:8000 over two A3 sheets the astronaut lists 82 (places of worship, schools, a hospital, fire stations, cemeteries, a keep, a track, pools and car parks) rather than 256. The worker sends them with `done`; `RenderResult.sites` carries them. The A3 1:2500 astronaut lists 55: two places of worship, two schools, a fire station, a cemetery, two fountains, a pitch, a track, five car parks, six bus stops and 34 shops.
- *The panel* (`TownSiteList` in `pin-panel.tsx`): under the pins, **Placed by the town** with a count, a **Show on the preview** key, and a hairline list by kind that folds open onto numbered sites; the selected one's row has **Pin it**, which adds a pin of that kind on the spot (`newPin()` at the site's picture position) and selects it. The kind of the selected site opens wherever it was picked. The selection is the site itself, matched in each new drawing, so it goes when the site does.
- *The preview* (`site-layer.tsx`): the sites as small faint symbols (the pins' icons in muted grey at 55%), the selected one in the signal colour, each a button: click or Enter selects, Escape lets go. A pin or mask being edited takes the preview's overlay instead (`ImageLayers` in `stage.tsx`, which also keeps the preview's complexity where React Doctor had it).
- *Checked in the browser* (headless Chromium through Playwright against `npm run dev`, image mode unlocked in that browser): at A3 1:2500, the list, the markers, picking a school in the list and a fire station on the preview, and Pin it, after which the pin reads *in the town*, the list drops to 54 and the school is no longer listed; at 1:8000 over two A3 sheets, the markers on both sheets over the town and none in the gap. No console errors. Not checked: 1:1000, other pictures, and touch.
- *Tests:* a pinned school and pitch from the list are made where the town's stood, and drop out of the list. React Doctor: 59, 151 warnings, as before.

**Notes from S8.**
- *Crops* (`patchwork()` with `Crops`, `cropShare()` in `src/image-ground.ts`). Each style has its shares of orchards and vineyards (hand estimates: Mediterranean 15% and 25%, French 10% and 20%, central and eastern 12% and 8%, Alpine 12% and 6%, British 8% and 1%, North American 8% and 3%, Australian 8% and 6%, arid 15% and 8%, East Asian 10% and 2%, Dutch 10% and none, Nordic 5% and none, tropical 15% and none; any other the old 12% and 11%). Orchards are twice as likely within 300 m of suburb, rows, old town or blocks and 0.6 times beyond. Crops come in runs: a parcel goes on with the crop of the one before it in its strip at 0.55, and a run starts so rarely elsewhere (twice as readily beside one in the strip before, which the start's odds allow for) that the crop keeps about its share. Over 16 km² of farmland and four seeds, shares of 15% and 25% come out at 13.8% and 26.6% on average, and 12% and 8% at 11.2% and 6.9%; runs break at strip ends, so a seed alone can be a few points off either way.
- *The picture* (`cropOdds()`, `cropLook()` in `src/image-cues.ts`), as far as Likeness lets it count, multiplies each crop's odds by `exp(L · (gain + cue))`. The gain is the tone each crop lays down against a plain field's, from orchards and vineyards calibrated as covers (`npm run calibrate -- --sites` now measures them over fields under a pin: at 1:2500, vines lay down about what fields do and orchards much more). Rows, a textured parcel whose contours all run one way (edge share × coherence × agreement), add 3 for vines and take 3 from orchards, as rows plain enough to show are vines more often than fruit trees; a dotted mid-tone texture with no one way adds 2 for orchards. A crop whose rows the picture shows takes their direction (`Area.rows`, which the renderer's rows follow). Under a field pin over a picture plain on one half and in rows on the other, at 1:8000 more than half the parcels on the rows half are vines at Likeness 0.6 (133 in 238) against 5% at 0; at 1:2500, 9 in 29 against none, each with its rows along the picture's within a few degrees.
- *Marsh and scrub* (`meadowCover()`): marsh at the water's edge 1.6 times as wide in the Dutch style, 1.3 Nordic, 1.2 British, 1.1 eastern, 0.8 Australian, 0.7 Mediterranean and 0.4 arid, where it mostly falls below the land plan's cells; scrub at a wood's edge twice as wide in the arid style, 1.7 Mediterranean, 1.6 Australian, 1.2 North American, 0.8 Nordic and 0.6 Dutch; and twice as wide again on rough ground, meadow within 60 m of fields. On the disc at 1:8000, its lake has 21,800 m² of marsh in the Dutch style, 12,800 in the central and none in the arid.
- *Rock and quarries* (`rockSites()`, `ROCK_RATE`): pits by the road at 0.22 × the style's rate (Alpine 2, Nordic 1.8, arid 1.5, Mediterranean 1.3, Australian 1.2, French 0.9, central and eastern 0.8, tropical 0.6, Dutch 0.1), and outcrops on the 120 m grid in that share of its cells, with a second smaller one in a cell where the rate is above 1 (salts 14791–14795). The gradient at 1:8000 has 59 outcrops in the Alpine style, 22 in the central and 3 in the Dutch.
- *Results.* Likeness lab against S7: unchanged in every case (few test pictures have farmland or rock at their scales), mean 46.6. No golden changed. The playing-fields picture has no farmland, since zoning makes its greens suburb near the town, so the rows test uses its own picture under a field pin.
- *Not done yet:* marsh at the ends of lakes, inside river bends and along streams; scrub round rock, quarries and railways; the picture's mottled greens for scrub and grey texture for rock; small allotment sites along railways and rivers (§9.4); and the lab's shares (S2).

**Notes from S7.**
- *Keeps* (`townKeeps()`, at the sites stage, through the pin's placer). A settlement with old town has one at a chance by style (central 60%; alpine, British and French 50%; eastern and Mediterranean 40%; generic 30%; Nordic 25%; Dutch, arid and East Asian 20%; North American, Australian and tropical none), scaled by Amenities (salt 14224), at most one to 3 km. It takes the best of the settlement's roomy courtyards in old town and rows (rows half the time, as before) and points at the old town's edge, within 60 m of open land, water or a park, on a site of its own; water adds 0.3, and where the picture is dark, as a keep's mass is, it adds up to Likeness. This replaces the courtyard keep the build put in the first roomy courtyard it met, in any style. Keeps of the town's own carry `Building.keep`, so the build leaves their ground free and they get the pinned keep's heavier battlements.
- *Monuments* (`townMonuments()`), each on a pocket square of its own, the pin's 'pocketSquare' site:
  - *Closing the view.* At a T whose stem runs straight on for 200 m or more, followed back through crossroads where it carries on within about 15° (the street graph breaks at every junction, so single edges almost never reach 200 m), six in ten get a fountain or statue (salt 14227) on a square 22 m beyond the junction, facing the street the stem meets. Longer views first.
  - *Beside the anchors.* Half the town halls with no square within 60 m get one in front; a village church gets a memorial statue on a small square (16 × 14 or 12 × 12 m) at a share by style (British and French 60%, central and alpine 40%, Dutch, Nordic, eastern and Mediterranean 30%; salt 14226).
  - Monuments stand 300 m apart and 120 m from a square, which keeps the renderer's own. A pocket square is paler than the houses it takes, so the shares fall where the picture is dark, by Likeness.
  - `squareMonuments[].pin` is optional. `revealMonuments()` moves a hidden one of the town's own on its square as it does a pinned one, and drops it if no spot shows it; the square stays.
- *Results.* Likeness lab against S6: mean 46.6 → 46.6, *follows* 0.673 → 0.673; the disc at 1:1000 −0.8 (a keep and a memorial in a village next to blank paper), every other case within ±0.1. Goldens: gradient +0.001, disc −0.003 (a memorial beside its village church; floor 0.425 → 0.42), the rest unchanged. The gradient at A3 1:2500 now has a keep in a perimeter block's courtyard, fountains closing two straight streets and a statue at a third; in the British style, five monuments; in the North American, no keep. Close-ups: a keep with corner towers at the disc village's edge and a memorial statue on a small square beside its church; fountains and a statue on pocket squares across the heads of long straight streets.
- *Not done yet:* fountains where park paths cross (image-mode parks have a loop and one path across, so they rarely cross), monuments on roundabout islands (the renderer draws a tree there), Y forks in old town, and the picture's cues for both (a small dark spot, a compact dark mass) beyond the darkness term.

**Notes from S3.**
- *Site materials.* `npm run calibrate -- --sites` sets out pins of one kind on a meadow (car parks among low suburbs, which they need a street for) and measures each pen over the sites' own footprints, at 1:1000–1:8000 and 25°, 40° and 55° (`SITE_MATERIALS`, `siteMaterial()` in `src/image-tone.ts`). Pinned cemeteries now get the town's band of trees too, so the two are measured alike.
- *Drawn, sites are not pale.* The plan assumed a pitch, a court or a car park is paler than the houses round it. Measured, a pitch lays down about as much ink as low suburbs at 1:2500, and a tennis court (45% of its footprint in its lines) and a car park (36%) as much as terraces, since their markings are drawn with a full pen over small footprints. Courts and pitches fade to meadow where their LOD hides them. So the tone gain is honest, from these materials, and what recognises a playing field is its look in the picture, not the ink it lays down.
- *`SiteFit`* (`src/image-cues.ts`) weighs a site against the picture, as far as Likeness (masks included) lets it count: `fit = gain + look × (1.5 + outline)`. `gain` is the tone it lays down against the zone it takes, over 36 samples, in steps of 0.3 and at most ±1.5. `look`, for kinds with one (pitches, courts, tracks, pools, car parks), is how plainly the site covers an even patch paler than the ground on each of its four sides, half and one site beyond; a long band open at its ends, or a site half on a patch, has none. Where the look is plainly against it, the picture can only count against the site. `outline` is how strongly the picture's edges run along the sides. It replaces S5's paleness term and the car parks' tone factor.
- *Turned along the picture.* A site from a cue tries the patch's own direction first (the structure tensor's, brought onto the ground); with a score, `findPinnedSite()` takes the best-fitting way the nearest clear ground allows instead of the first. At Likeness 0 every way scores 0, so the first still wins. A site from a cue keeps the patch's direction at any size that fits (a small-sided pitch if a full one won't) before it is turned: with industry zoned to its share, a main road came to pass a playing field close enough that a full pitch fitted only turned across it.
- *Cues.* A difference of Gaussians over the target's tone, at a site's size and 1.5 and 2.25 times it, from running sums on coarse cells, with one cue to a patch. It runs for pitches and tennis clubs; a pool's look is pale and blue, which tone can't tell. Patches under 6 mm across on the sheet are skipped: noise in the picture, and the sites no longer show much (pitches beyond about 1:6000, clubs beyond 1:3500). It costs 13 ms cold at A3 1:2500, under 10 ms warm at every scale, and nothing at 1:8000.
- *Cues are candidates only where they plainly show the look* (look ≥ 0.5), at 0.8, below a settlement's best rim, plus the weighted fit, and their sites are sought within a site's breadth. Letting every pale blob in on its tone gain moved sites about and cost the stripes golden 0.007.
- *Spacing is soft.* A candidate nearer than its kind's spacing to a site already placed still comes after every other, the farther from it the sooner, so where a budget must be met inside the spacing the next site goes as far away as it can rather than to whichever candidate came first (which had put a second pitch on the same playing field).
- *Playing fields, laid out before the streets.* A cue with a plain look whose patch also ends all round (darker in 12 of 16 directions just beyond a pitch's size and beyond the patch's, which a crossing of pale streets is not) is a playing field. Before zoning, its ground leans to park by up to 0.25 ΔE × Likeness × look (`fieldHints()`, `ZonePin.pull`), and the park is kept however small. That ground is the seed's own (`fieldGround()`, salts 14229–14232 and 14796–14799): 1.15 to 1.7 times the patch each way, turned up to 11° from it, off its middle within the room, and with each corner cut off at a slant at odds of 0.35; the patch always fits inside. Where most of it comes out park, the park takes its outline cell by cell rather than the outline of the superpixels it leaned, and the leaned superpixels beyond it take the ground round them (`ringHints()`), so the seed changes a field's ground and not only what stands round it. With a field in view, a new seed zones the ground again. The streets then leave it open, as real towns lay out their grounds before the streets round them; without this, zoning made the picture's pale rectangles suburb and streets ran through them. Town cemeteries keep off these fields. A plain field with a weighted fit of 0.5 may bring a pitch beyond the settlement's budget, at most twice the budget (decision 4).
- *The playing-fields picture* (`fields` in `test/support/pictures.ts`): three pale rectangles, two turned, and a pale ring on park green beside a grey town. At A3 1:2500 and Likeness 0.6 each rectangle gets a pitch lying within 1° of it; at 0 none does. Larger patches (the same picture at 1:1000) aren't taken as fields, and the ring isn't a cue for a track or roundabout yet.
- *Results.* Likeness lab against S6 (24 drawings): mean 46.6 → 46.5, *follows* 0.671 → 0.669, nearly all from the disc at 1:1000 (−2.2), where the pitch and cemetery moved between two places on pale meadow. That drawing is so near blank paper that its mean ΔE rising from 0.041 to 0.042 is two points. The disc at 1:2500 gained 0.5. Without it, every case is within ±0.3. Goldens against S6: gradient +0.002, landscape +0.002, stripes +0.003, disc −0.001, cross −0.006, bands unchanged. Close-ups: the three fields' pitches, each in its small park, with the light hatch pitches keep under their markings in a park.
- *Not done yet:* the steeple cue for worship, signatures for fountains and statues (S7), rings for tracks and roundabouts, and colour (a pool's blue).

**Notes from S6.**
- *Bus stops* cover the homes that show (`townStops()`): a 350 m walk, 1,500 homes a stop, 250 m apart, along trunk to tertiary streets and minor ones of 300 m or more (which count for less). Each chosen point gets a stop on each side of the street, 18 m apart, wherever the verge is free. A stop within 100 m of a school, hospital, town hall, pitch or campsite, or serving 500 homes, has a shelter. This replaces the 24% roll (salt 14705), which in practice made at most one stop a drawing: its verge point mostly fell on ground no stop may take. A town at A3 1:2500 now has 8–20 stops.
- *Petrol stations* (`townFuel()`): one for every 3,000 homes that show, in settlements of 300 homes and up, on trunk to tertiary roads, 800 m apart. They are likelier within 200 m of the settlement's edge, in works districts and on busier roads, and never stand in the old town. Each reserves its forecourt as a pinned station does. This replaces the works-only roll (salt 14704).
- *Car parks beside anchors.* After the landmarks, `parkingSites()` runs again with anchors: town halls and hospitals (always), schools (six in ten), churches (three in ten), half as often again in the North American and Australian styles. A car park is less likely where the picture is dark, by Likeness. Each stands within 150 m, off a nearby street, outside the old town, clear of landmark lots, at least 80 m from another. Car parks for the build stage's anchors (sports grounds, pools, cemeteries, campsites) are not built yet.
- *Crossings and lights that anchors draw* go on a copy of the street plan's controls at the end of the build. A school requests a zebra on the direct approach from its gate or street-side entrance. Bus stops use the nearest eligible street within 30 m. Both keep 12 m from the street's ends and 30 m from another crossing. `signalsNear()` lights the main junction (three arms or more, two of them trunk to tertiary) nearest each fire station and hospital within 150 m.
- *Results.* Likeness lab against S5: mean 46.6 → 46.6, *follows* 0.671 → 0.671. The disc golden lost 0.6 points (0.435 → 0.429) to a car park that took five terraced houses in its village. Its floor is now 0.425; until S3 weighs every kind against the picture, the disc pays for each facility in its small dark village. Close-ups: a stop pair with its shelter, and a car park with marked bays beside a civic building.
- *Shops* (`townShops()`, replacing `shoppingStreets()`). Each core keeps a tenth of the terraces and flats within 240 m, most on its high street as before, then round its squares and along its main roads. Beyond the cores, a tenth of those along trunk to tertiary roads have a shop. Local parades of three to eight shops (salt 14222) stand at junctions with a main arm outside the cores, on the plots nearest the junction, main streets first: chosen by covering the homes that show, one per 2,000 within a 600 m walk, 400 m apart, from 300 homes; the cores count as covering theirs. Corner shops stand at junctions in rows and old town, on the terrace within 18 m, 200 m from any other shop, at a share by style (British 30%, Dutch, French and Mediterranean 20%, central, eastern and North American 15%, others 10%; salt 14223). The old roll spread a tenth of every terrace and flat at random: the gradient at A3 1:2500 had 236 shops among about 5,000 homes, nearly 50 per thousand, against about ten in real towns. It now has 95; at 1:1000, where shop fronts show, 32 against 46. Shop fronts don't show beyond about 1:2000, so the counts at 1:8000 (52 against 290) don't change the drawing.
- *Roundabouts* (`roundaboutOdds()`): the learnt odds are multiplied by 3 where a trunk to secondary road meets built land with open land and built land 100 m round it (a road coming into a settlement), by 3 where five or more streets meet, and by up to 1 + 9 · Likeness · cue where the picture shows a pale disc, or a pale ring round a darker island, of the roundabout's radius within 15 m of the junction (`discCue()`: pale all round but for one sample, against the middle of twelve readings at 1.8 radii, so a pale street through it isn't one). The learnt odds in the test pictures' styles are low, so this adds few: one roundabout in the landscape at 1:8000 and none elsewhere.
- *Crossings at park gates:* where a footway ends within 12 m of a street (`crossingsAt()` takes a reach for each place). Most drawings have one or two such gates; a zebra crosses the street there.
- *Results.* Likeness lab against S3: mean 46.6 → 46.6, *follows* 0.673 → 0.673, every case within ±0.2. Goldens: stripes −0.001, the rest unchanged.
- *Not done yet:* lights along the high street and at secondary schools, crossings along square frontages and the high street, shops round squares beyond the cores, and the style shares from the amenity lab (S2).

**Notes from S5.**
- *Sports grounds, tennis clubs, basketball courts and pools* are set aside before the houses (`townRecreation()`, after the cemeteries). Candidates are a settlement's rim, best at its last row (30 m in) so the ground taken is mostly the open land beyond, and its parks of a hectare or more.
  - A football pitch goes to every village of 150 homes in European styles (400 elsewhere). Towns get one more for every 3,000 homes, at least 1 km apart, and a town's first ground gets a running track beside it.
  - Tennis clubs of two to four courts side by side (by seed) go to small towns and up, one per 4,000 homes.
  - Basketball courts: one per 3,000 homes of blocks and towers, on open ground among them.
  - Pools: one per 15,000 homes, or 8,000 in warm styles, 3 km apart, in a park or beside a sports ground.
  - Lidos on shores are not built yet.
- *Paleness, a first piece of S3.* Pitches, courts and pools are pale, so their candidates gain where the picture round them is pale and lose where it is dark, up to ±Likeness (`paleness()`, `toneAround()`). The disc's new pitch stands on the pale meadow outside its village, not inside it.
- *Playgrounds* (`townPlaygrounds()`) are chosen before the houses too, since rows and old town have no open ground once built. Each covers a 400 m walk and 800 homes, at least 150 m from another. Candidates are a map-fixed 50 m grid in parks, courtyards of 900 m² or more, and plots among the houses (among blocks and towers first, the old town last). The pass is skipped where swings don't show, judged at the reference Detail and nib (finer than about 1:2,200), so Detail and the pen never move a site.
- *Campsites* (`townCampsites()`): one per 3 km of shore or wood edge in open country, on meadow at least 200 m from a settlement and within 70 m of a track or lane, at least 1.5 km apart, with the pin's site test. This replaces the meadow-track roll (salt 14706). Such country is rare in the test pictures, so few drawings have one.
- *`reserved`* now marks only what the town sets aside before the houses (cemeteries, recreation, playgrounds). Park courts laid out after the houses carry neither it nor a pin.
- *Results.* Likeness lab against S4: mean 46.7 → 46.6, *follows* 0.674 → 0.671; drawings take 3–8% longer. Goldens moved by −0.002 to −0.007, the disc 0.441 → 0.435 (floor 0.43). Close-ups: a four-court tennis club, a football pitch and a running track side by side on meadow at the edge of town; a pool beside a pitch; a playground in a courtyard among rows.

**Notes from S0.**
- *Amenities* (`imageAmenities`) sits in the Pins section and in masks. `amenityFactor()` maps it to a multiplier: as set up to 100%, then growing to eight times at 200%, so the top of the slider reaches well past the old rolls. Each existing roll is scaled by the factor where it stands, and spacings are divided by its square root. `leftOut()` gates what isn't a roll, and never leaves anything out at 100% or more, so the default drawing was byte-identical after S0.
- *Not under Amenities:* signals and crossings keep their learnt rates (roundabouts have More roundabouts; since S6 the crossings and lights anchors draw are under Amenities); the renderer's own fountain or statue on every square stays; orchards, vineyards, marsh, scrub, rock and quarries follow style and picture, not the slider. A town at 0 therefore still has crossings and square monuments. §8.1 and §7.5 bring those under the planner.
- *Pin outcomes by id.* Landmark and fire-station pins report the site their placer made (`Built.pinsMade` for fire stations put in a building), checked against a building of the kind within reach, so the town's own schools can't make a failed pin look placed.
- *The sites stage.* `imageLayout()` is `siteLayout(streetLayout(…))`. Car parks, landmarks, fire stations, keeps and square monuments are chosen on a clone of the streetscape, cached on their own key (Amenities, `SITE_KEYS` masks, `site`-stage pins). Moving the slider or such a pin no longer re-traces the streets. Pin stage `site` is new; the fire pin moved there from `build`. Car parks now come after the railway and rock outcrops; no golden changed.
- *The lab* prints the settlements and each kind's count where it shows, writes `<case>-sites.json` (sheet positions, for close-ups), and takes `--amenities`.

**Notes from S1.**
- `homesOf()` in `src/image-siting.ts`, on a 25 m grid over the land plan. Settlements close gaps under 100 m. An open settlement takes at least the rank of its fabric. Each cell knows whether it shows on the sheet (`view`), and each settlement its homes in view (`seen`).
- The plan reaches well beyond what shows (box and margins), so rates use homes in view: the gradient at A3 1:2500 holds 12,900 homes in its plan but about 5,000 on the sheet.

**Notes from S4.**
- *Capacity.* A radius alone let one church cover a whole old town. So a site serves the homes within its reach nearest first, up to as many as one site serves (`Coverage.serve(…, most)`). Catchments are summed as the square of the circle's area from running sums, interpolated across cells, so each candidate costs four lookups.
- *Hand estimates now in the code:* worship 2,000 homes, 600 m in older fabric and 1 km in suburbs, at least 40 homes; schools 1,500 homes within 700 m, settlements of 400 homes and up; hospitals one per 25,000 homes in view, fractional by seed, 3 km apart; fire stations 12,000 homes within 1.5 km as the crow flies (not yet by street, §5.5), villages from 150 homes; town halls in every small town and up and 60% of villages, within 400 m of the core; cemeteries in every town plus one per 12,000 homes, and half the villages.
- *Where.* Churches, schools and hospitals take runs of lots, with sites of their own (`pinnedSite()` at the chosen point, reach 60 m) where the lots run out. Fire stations always stand on sites of their own with an apron, on non-service roads. Cemeteries take the rim of a settlement (within 100 m of its edge, not in works) through `findPinnedSite()`, in four sizes from 90 × 64 m down. They are `reserved` areas, protected like pinned sites, with conifers and broadleaf trees in a 9 m band inside their edge.
- *Hospitals are rare now:* the old roll made a quarter of large apartment blocks hospitals. In the lab, one appears per city-sized view at 1:8000 and none at 1:2500.
- *Results.* Likeness lab at 1:1000, 1:2500 and 1:8000 (24 drawings) against S1: mean likeness 46.8 → 46.7, *follows* 0.676 → 0.674; drawings take up to 7% longer at 1:8000 and about as long at finer scales. The disc lost most: −1.1 at 1:1000 and −0.8 at 1:2500, where a fire station, a cemetery and a school now stand beside a village in a dark disc on pale ground. Its golden's floor moved from 0.445 to 0.436; the other goldens moved by 0.002 or less. Close-ups checked by eye: the disc village's fire station (engines on the apron), the gradient's cemetery at the town's edge, a school among rows.
- *Not done yet:* fire cover by street distance, the old edge for cemeteries (§3.3; the rim stands in), courtyard schools in perimeter blocks, the steeple cue (S3), and learnt values (S2).

Pins let you put a church, a pitch or a petrol station exactly where you want it. But a town laid out from a picture should already have what real towns of its size have, standing where real towns put them, and where the picture suggests them. Today image mode places some of these kinds by itself. Each uses its own die roll (`vary(x, y, 14705) < 0.24`), a fixed spacing or a fixed grid. Others never appear unless pinned. This plan replaces those rules with one **siting planner**. It works out who lives where, knows from real towns how many of each thing a town like this has and where they stand, reads the picture for places where a thing would make the drawing look more like it, and puts each thing up with the same code its pin uses.

Read [image-mode.md](image-mode.md) first, especially the notes on pins and masks, §8 (zoning), §12.4 (landmarks) and §13 (ground). Read [coordinates.md](../coordinates.md) for determinism.

**Contents:** 1 What it does · 2 Where things stand · 3 The siting planner · 4 The amenity lab · 5 Civic buildings · 6 Recreation · 7 Streets and shops · 8 Monuments and keeps · 9 Ground · 10 Settings, interface and catalogue · 11 Changes to existing code · 12 Testing · 13 Milestones · 14 Decisions for you · 15 Risks · 16 References · 17 Places of work and transport · 18 Airfields and ferries

---

## 1. What it does

- **Every pin kind can also be placed by the town.** The town places each of the pin kinds itself (36; 41 since S10 and 43 since S11), in numbers that suit the town, wherever there is room. A pin is then a way to choose a place, not the only way to get the thing at all.
- **How many comes from real towns.** Rates, catchments and spacings are learnt from real places by a new lab (§4), as the junction, adjacency and floorplan labs already do for their tables. Until the lab has run, hand estimates (§3.4) stand in, as the hand material table did before calibration.
- **Where comes from three things.** The first is what real towns prefer: a school beside a park, a cemetery at the old edge of town, fuel on the road into town. The second is how the town is laid out: who lives within reach, which streets carry the traffic, where the settlement ends. The third is the picture: a pale rectangle in a green area wants to be a pitch, and a thin dark upright stroke wants to be a steeple.
- **One placer per kind.** The code that puts up a pinned school also puts up the town's own. The town only chooses the point (§3.9). The two can't drift apart, and every rule that keeps a pinned site believable holds for the town's own sites too.
- **Pins come first and count.** A pinned school serves its neighbourhood, so the town doesn't put another one beside it (§3.10).
- **One slider.** **Amenities**, from 0 to 200% (default 100%), sets how much the town provides by itself. At 0 the town has only what the pins ask for. Masks can set it locally (§10).

The rules of [image-mode.md §3](image-mode.md#3-rules-the-mode-keeps) hold: map mode is unchanged, nothing fetches at run time, the same picture and settings give the same SVG, and *believable beats like*: the picture only ranks sites that already pass every hard rule.

---

## 2. Where things stand

Each pin kind, what image mode places without a pin today, and what is missing.

| Pin | Catalogue entry | Placed by the town today | Missing | § |
| --- | --- | --- | --- | --- |
| Place of worship | `kind-worship` | A church beside each square of 600 m² or more outside suburbs. One in each 500 m parish grid cell with 30 open lots and none within 350 m. Street chapels on 6% of plain terraced houses, 390 m apart (`civicSites()`). A parish church for European towns with 30 homes and none in view (`parishChurch()`). | Spacing comes from a fixed grid, not from how many people live there. Only a church whose lot is twice its footprint gets a churchyard. | 5.2 |
| Town hall | `town-hall-flags` | One per drawing: beside the largest square, or else nearest the main core. | A second village on the sheet gets none. | 5.3 |
| School | `kind-civic` | Beside each park of 1 ha or more in suburbs and rows, 700 m apart, with a pitch (`pitchBy()`). | Where there is no large park, there is no school. Old town, blocks and towers never get one, and there are no secondary schools. | 5.1 |
| Hospital | `hospital-helipads` | A quarter of apartment blocks of 600 m² or more and under 35 m, at most one per 800 m. | In effect one for every 800 m of flats, and none anywhere else. It is a converted block, not a hospital site. | 5.4 |
| Fire station | `emergency` | 4.5% of buildings of 140–700 m², 480 m apart. | Chosen at random, not to cover the town. It may face a lane and has no apron. | 5.5 |
| Cemetery | `cemeteries` | A churchyard round a church whose lot is twice its footprint. | No town cemetery. | 5.6 |
| Football pitch, running track | `pitches` | Football pitches only beside schools. Tracks on a tenth of park recreation sites. | No sports grounds. | 6.1 |
| Tennis, basketball | `pitches` | Single courts beside park paths (`parkSites()`). | No tennis clubs, and no courts on estates. | 6.2 |
| Swimming pool | `pools` | Pools in back gardens only. | No public pools or lidos. | 6.3 |
| Playground | `playgrounds` | About one park-path site in five, at least 140 m from other recreation. | Only in parks. None in courtyards or on estates. | 6.4 |
| Campsite | `campsites` | A fifth of meadow-track stretches, 550 m apart. | Not drawn to water, woods or beaches. | 6.5 |
| Bus shelter | `bus-stops` | 24% of tertiary-and-up segments, 150 m apart. | No routes. Stops stand too close, aren't paired and aren't at schools or squares. | 7.1 |
| Petrol station | `fuel` | 15% of main-road spots in works zones, 350 m apart. | None on roads into town or in villages. | 7.2 |
| Car park | `parking` | 16% of 45 m stretches in works, blocks and the main streets of rows, 220 m apart. | Not where people drive to. | 7.3 |
| Shop front | `shop-fronts` | A tenth of terraces and flats, most on one high street per core (`shoppingStreets()`). | No local parades and no corner shops. | 7.4 |
| Roundabout, traffic lights, crossing | `roundabouts`, `street-markings` | Learnt per junction from 80 real places (`image-junctions.ts`). | They ignore the picture and what stands nearby: a school gate, a bus stop, a fire station. | 7.5 |
| Fountain, statue | `fountains` | The renderer's `squares()` puts one on every square of 400–40,000 m². | No pocket squares, roundabout islands or park crossings. | 8.1 |
| Castle keep | `castles` | One freestanding keep in a roomy old-town or terraced courtyard. | No keeps at the edge of town, by water or above a park, and no difference between styles. | 8.2 |
| Orchard, vineyard | `orchards`, `vineyards` | 12% and 11% of farm parcels, at random. | Style, setting and picture play no part. | 9.1 |
| Marsh, scrub | `marsh`, `scrub` | Meadow within about 30 m of water, or about 24 m of woods. | Streams, rough ground, dry styles and the picture play no part. | 9.2 |
| Rock and scree | `rock` | Pits beside rural roads, 500 m apart, and outcrops on a 120 m grid. | The same in every style. | 9.3 |
| Park, wood, water, square, fields, meadow, sand, allotments | `parks`, `woods`, … | Zoned from the picture. | Nothing for the zones themselves (§9.4). | 9.4 |
| Farm *(S10)* | `farmyards` | Barns on 45% of 60 m steps along rural roads and tracks, 220 m apart (`fieldBarns()`). | Too many, and the same in every style: dispersed farmsteads and nucleated villages look alike. | 17.1 |
| Quarry *(S10)* | `quarries` | Pits beside rural roads by the style's rate (S8). | No pin. | 17.2 |
| Harbour *(S10)* | `moorings` | Nothing. | No harbours; boats moor only where a street meets the water. | 17.3 |
| Railway station *(S10)* | `platforms` | One village station near the main core (`villageRailway()`). | No pin. | 17.4 |
| Ferry *(S11)* | `ferries` | At most one crossing a water body and one on all the lakes (`ferryLandings()`). | No pin, and ferries beside bridges. | 18.2 |
| Airfield *(S11)* | `airfields` | Nothing. | No airfields. | 18.1 |
| Factory chimney *(S10)* | `stacks` | The renderer's roll on 22% of halls over 1,500 m². | No pin, and the same in every style. | 17.5 |

---

## 3. The siting planner

### 3.1 One pass, in the stages pins use

```
zones ──► homes (§3.2) ──► settlements (§3.3) ──► budgets (§3.4)
                                                     │
layout stage (imageLayout):                          ▼
  streets ─► blocks ─► pins ─► anchors: town halls, worship, schools, hospitals, fire stations,
                               keeps, monuments ─► car parks and street controls they bring
build stage (imageBuild):
  pinned sites ─► the town's sites: cemeteries, sports grounds, pools, courts, campsites
              ─► buildings ─► shops, bus stops, fuel, playgrounds
```

Each kind's own sites are chosen in the stage where its pin is put up, straight after the pins: a layout key for the streets, a sites key for car parks, landmarks and monuments, and a build key for the rest. The fire station pin moves from the build stage to the sites stage, so a station can get a site of its own (§5.5).

Choosing sites must not re-trace the streets. `imageLayout()` gets a **sites stage**. Its cache key is the street layout's key plus Amenities and the `site`-stage pins, so moving the slider or a landmark pin reuses the streets and blocks (about 1 s at A3 1:2500) and redoes only the sites.

The planner lives in `src/image-siting.ts` and draws nothing. Salts 14200–14399 are reserved for it. Grep before taking one. The salts of the rolls it replaces (such as 14066/14067 for the parish grid, 14700/14701 for hospitals and fire stations, 14705 for bus stops and 14750 for car parks) stay retired and aren't reused.

### 3.2 Homes: who lives where

Catchments and budgets need to know where people live, before any building stands. `homes(zones, style)` gives each zone cell a **homes index**: an estimate of dwellings from its label and level.

| Label | Homes per hectare, level 0 → 1 (hand estimate) |
| --- | --- |
| `suburb` | 10 → 30 |
| `rows` | 35 → 70 |
| `old` | 50 → 120 |
| `blocks` | 90 → 200 |
| `towers` | 120 → 300 |
| `works` | 0. It gives **jobs** instead, which car parks, fuel and bus routes read. |

It is an index, not a census. The amenity lab (§4) runs the same function over real places labelled with the same zones and learns its rates *per unit of this index*. Whatever the index gets wrong about absolute numbers cancels out between the lab and the drawing. Only the shape of the function (how much more a level-1 block holds than a level-0 suburb) has to be right, and the lab checks that against real footprints and storeys.

### 3.3 Settlements and their rank

Built land closed over 100 m gaps, in connected pieces, gives **settlements**. Each has its homes, its core (the nearest of `st.cores`, or the middle of its densest part), an **edge distance** per cell (`chamferDistance()` from open land) and an **old edge**: where older fabric (`old`, `rows`, `blocks`) meets `suburb`. Real towns put cemeteries, sports grounds and fire stations on the edge of the town as it was when they were built.

A settlement's **rank** (hamlet, village, small town, town, city) comes from its homes. A drawing at 1:1000 sees perhaps 400 m of a city, so a settlement that runs off the plan is an **open** settlement. Its rank is the larger of what its homes say and what its densest fabric implies: `towers` or `blocks` mean at least a town. Rank decides which kinds every settlement of that size has at least one of, as central-place theory would have it (Christaller): a village has a church and a pitch, and a town also has a secondary school and a pool.

### 3.4 How many of each

Each kind is one of three types:

- **Presence kinds** (town hall, hospital, secondary school, pool, castle). For each settlement, the expected number is `E = presence(rank, style) + rate(style) × homes`. Its whole part is placed, and one more where `vary(core, salt) < frac(E)`. For an open settlement, `homes` counts only what lies in the plan, so a 1:1000 view of a big town shows a hospital now and then, as the seed has it, and not always.
- **Covering kinds** (primary schools, playgrounds, worship in towns, fire stations, bus stops on their routes). The town places sites until the learnt share of homes (starting at 80%) is within the catchment of one, by walk or, for fire stations, by drive along the streets. The number follows from the coverage, capped at 1.5 × the rate's expectation.
- **Generated kinds** (car parks, crossings, shops on parades). These come with the anchors that draw them (§3.12).

Amenities multiplies every rate and presence, divides catchments and spacings by √Amenities, and is read where each site stands, so masks can raise or lower it locally.

Starting values, to be replaced by the lab's:

| Kind | Type | Starting value | Catchment or spacing |
| --- | --- | --- | --- |
| Primary school | covering | 1 per 1,500 homes | 700 m walk |
| Secondary school | presence | towns from 6,000 homes | 2.5 km |
| Place of worship | presence in villages, covering in towns | 1 per village; 1 per 2,000 homes | 600 m in old town and rows, 1 km in suburbs |
| Town hall | presence | 1 per settlement of village rank and up | – |
| Hospital | presence | 1 per 25,000 homes | 3 km apart at least |
| Fire station | covering | villages from 500 homes; towns covered within 2 km by street | 2 km drive |
| Cemetery | presence | villages without a large churchyard, and towns: 1, plus 1 per 12,000 homes | 1.5 km |
| Sports ground | presence | villages from 300 homes; towns 1 per 3,000 | 1.5 km |
| Tennis club | presence | 1 per 4,000 homes | 1 km |
| Public pool | presence | 1 per 15,000 homes, more in warm styles | 3 km |
| Playground | covering | – | 400 m walk; 150 m apart |
| Bus stop | covering along routes | every 350 m of route | 200 m apart |
| Petrol station | presence | 1 per 3,000 homes, on main roads | 800 m apart |
| Shop parade | covering | outside the core, 1 per 2,000 homes | 600 m |
| Campsite | per area | 1 per 3 km of shore or wood edge in open country | 1.5 km apart |

### 3.5 Candidates

Every kind draws its candidate points from a few shared sources. Each source is computed once per stage, in a fixed order, on map-fixed keys:

- **Lots**: open lots and runs of them (the `entries` of `landmarks()`).
- **Verges**: points every 25 m along ways of each class, both sides (`besidePin()` without a pin).
- **Junctions**: graph nodes with their arms and classes.
- **Open ground**: a jittered 20 m grid (map-fixed, `B.cell`-style) over parks, meadow and the open parts of built zones that `siteGround()` allows.
- **Squares, courtyards, shores and wood edges**: `town.plazas`, `Block.court`, the water and wood outlines walked at 25 m.
- **Edges**: cells at a settlement's edge or old edge (§3.3).
- **Cues**: points where the picture asks for a kind (§3.7).

Candidates are kept only inside `box` (what can show) and on one panel of a multi-sheet layout (`onSheet()`).

### 3.6 What real towns prefer

`prefer(c)` scores a candidate's context by how much likelier it is at real sites of the kind than at random points of the same zones. It is a naive-Bayes sum of learnt log-ratios over a few binned features:

- the zone label under it;
- distance to the settlement's core and to its edge or old edge;
- the class of the street it fronts, and distance to the nearest primary or secondary road;
- distance to a park, a square, water and a wood;
- distance to the kinds it goes with or keeps away from: school to park, church to square, fuel to a main junction, cemetery to a church.

The lab (§4) learns each table per style, smoothed towards the pooled one, as the junction lab does. Hard rules aren't in `prefer()`: a candidate either passes the kind's placer (§3.9) or it doesn't.

### 3.7 What the picture asks for

`fit(c, kind, axis)` measures how much the drawing would gain in likeness if the kind stood at `c`, turned along `axis`. It reads the target as zoning does (tone alone, or OKLab under the reference pens when colour counts), so pens never move a site.

1. **Tone gain.** The footprint, and for tall things its walls up to their height, is projected onto the sheet. Over the target cells it covers, the planner compares the target with the zone's material (`material(label, level, warmth)`) and with the kind's own material: `gain = mean(|t − m_zone| − |t − m_kind|) / ΔE₀`. The kinds' materials are calibrated like the zones' (§11: `npm run calibrate -- --sites`). A pitch is paler than the houses round it, a cemetery sits between park and housing, and a hospital is a large dark mass.
2. **Outline fit.** The mean `edge` along the projected outline, weighted by how well each side runs along `dir`. A pitch whose touchlines lie on the picture's edges scores high.
3. **Signature.** Some kinds have a look: lighter than their surround and rectangular (pitch, court, car park), lighter and bluer (pool), a small dark spot (fountain, statue), a light disc or ring (roundabout, running track), or a thin dark upright line above the site (a steeple, read where the spire's tip would fall on the sheet). The contrast between the inside and a ring round it must have the kind's sign, or `fit` is 0.

Each candidate is tried at the street's angle, at the eight axes of `SITE_AXES`, and along the picture's local `dir` brought onto the ground, so a rectangle in the picture gets a pitch lying along it.

**Cue points.** So that a pale rectangle in the middle of a suburb gets a candidate even where no rule would make one, a scale-space blob detector (Lindeberg 1998) runs over `tone`. It uses a difference of Gaussians at the projected half-width of each kind with a signature, at the drawing's scale and tilt, built from `blur()`. Its local extrema of the right sign and strength become candidates for the kinds whose signature fits. Summed-area tables of `tone` and `edge` keep each candidate's means cheap. The pass should take under 40 ms at A3.

### 3.8 Choosing sites

For each kind, in the order of §3.12, the planner takes candidates greedily by

```
value(c) = cover(c) / need + prefer(c) + L(c) · fit(c) + view(c)
```

- `cover(c)` is the homes newly brought within the catchment, and `need` the homes one site serves.
- `L(c)` is Likeness where `c` stands, so at Likeness 0 the picture only acts through zoning.
- `view(c)` is a small bonus for a site that shows: on the sheet, where the target has weight, and for flat things not behind a tall zone. At the layout stage that test uses the zones' typical heights (`HEIGHT`). At the build stage it uses `streetView()`.

Each pick is the best candidate whose settlement still has budget, at least the learnt spacing from others of its kind. Its placer is tried. If the placer fails, the candidate is dropped and the next is taken. Gains only fall as sites are added, so a lazy greedy (Minoux 1978) keeps this near linear. This is the greedy answer to the maximal covering location problem (Church and ReVelle 1974). It is no optimum, but it is stable and easy to reason about. Ties break by `vary(x, y, salt)`, never by an array order that could depend on caching.

The weights all start at 1 and are tuned in the likeness lab against two things: likeness, and how typical the result is of real towns (the lab's held-out log-likelihood, §4).

### 3.9 One placer per kind

The pin code already knows how to fit each kind near a point. The planner reuses it, with the pin taken out of the signature:

```ts
/** Put a kind up near a point, as its pin would, within `reach`; `pin` names the pin it stands for, if any. */
type Placer = (at: { x: number; y: number; axis?: [number, number] }, reach: number, c: SiteContext, pin?: string) => Site | null;
```

| Placer | From | Kinds |
| --- | --- | --- |
| `onLots` | `run()` in `landmarks()` | worship, town hall, school, hospital |
| `ownSite` | `pinnedSite()` | the same, plus castle, pocket square and the new fire station and cemetery chapel |
| `openSite` | `findPinnedSite()` and `addSite()` | cemetery, pitches, courts, track, pool, playground |
| `verge` | `besidePin()` and `WAY_SITES` | bus, fuel, campsite |
| `carPark` | `place()` in `parkingSites()` | car park |
| `frontage` | `pinShop()` | shop |
| `inSquare` | `monumentInSquare()` and `placeCatalogueLandmark()` | fountain, statue |
| `junction` | the pin handling in `streets()` | roundabout, signals, crossing |

A pin calls its placer with `pinReach()`. The planner calls it with a short reach (one lot, 25 m), because it has already chosen the point. Hard rules (`Ground.clear()`, `occ.allows()`, `onSheet()`, `printableSite()`, the street rules) live in the placers, so they hold for both.

### 3.10 Pins and the town's own

- **Pins first.** As today, in pin order, before any of the town's own sites of their stage.
- **Pins are supply.** A placed pin covers its catchment and counts against its settlement's budget. The ad hoc `spaced()` and `near()` checks that keep the town's sites off pinned ones today become one `Supply` registry per kind, shared by pins and the town's own sites.
- **Outcomes by id.** Landmark pins report success by looking for any building of their kind within reach (`PIN_FOUND`). Once the town places many more schools, a failed pin would often look placed. Every placer returns the site it made, tagged with the pin's id, and `pinOutcomes()` reads those, as it already does for amenities.
- **Locality.** A site's value depends only on homes and supply within about twice its catchment. So moving a pin moves only the town's own sites near it, and a test holds that (§12).

### 3.11 Seen, and big enough to see

The planner draws nothing, but it asks the same level-of-detail rules the renderer does, as image mode's buildings already do (rule 5 in AGENTS.md). A kind is placed only where `shows(cam, LOD.<rule>, size)` says its marks will show. Ground uses such as cemeteries and sports grounds still take their ground at coarse scales, since the land reads even when the headstones and goal posts don't. Anchors that stand tall (churches, hospitals, keeps) are checked with `printableSite()`, as pinned keeps are, so the spire lands inside the drawing area and clear of reserved paper (Preserve empty space).

### 3.12 Anchors first, then what they bring

Real towns put things together, so the order matters:

1. **Anchors**, in this order: town halls (they need the squares), places of worship, schools, hospitals, fire stations, keeps.
2. **What anchors bring:**
   - a square in front of a town hall or church that has none (a pocket square, §8.1);
   - a churchyard;
   - a school's pitch or yard;
   - a car park with bays to match the anchor (§7.3);
   - a crossing at a school gate and traffic lights near a fire station (§7.5);
   - a bus stop for a secondary school or a hospital (§7.1).
3. **Ground uses**, which reserve land before houses take it (build stage): cemeteries, sports grounds, pools, tennis clubs, campsites.
4. **Street things** after the buildings: shops, bus stops along their routes, fuel, playgrounds.

The town ends up with recognisable clusters: a civic centre (square, town hall, church, fountain, shops, bus stop, a car park at the edge of the core); a school with its yard, pitch, crossing and stop; a sports ground with its car park at the edge of town; and a leisure corner by the water (lido, beach, campsite, car park).

---

## 4. The amenity lab (`npm run amenities`)

The lab learns the tables of §3.4 and §3.6 from real places, as the junction lab learns junction control. It writes `src/image-amenity-data.ts` (generated; don't edit by hand).

- **Places.** The adjacency lab's 60 places and the junction lab's 20 town edges, plus about 20 villages and rural places (`lab/amenity-places.ts`) for what centres lack: campsites, cemeteries, sports grounds, orchards, vineyards, quarries.
- **Sources.** Most of it comes from the tiles, through the usual loader and `lab/.cache`. The tiles carry the points (`KEY_POIS`: worship, schools, town halls, hospitals, fire stations, fuel, campsites, bus, castles, pitches, shops), land use (cemetery, pitch, playground, track, quarry), cover (orchard, vineyard, wetland, scrub, rock, sand, allotments) and pools. What the tiles lack comes from one Overpass query per place, cached like the junction lab's: `amenity=fountain`, `historic=memorial` and statues, `amenity=parking` areas, `highway=bus_stop` nodes, `leisure=playground` points and `sport=*` on pitches.
- **Labels and homes.** The adjacency lab's zone labelling on an 8 m grid, with levels from building coverage within 40 m. `homes()` (§3.2) runs over it, with settlements and ranks as §3.3 has them. The same functions run on both sides.
- **What it measures**, per kind and per style (from 3 places of its own), pooled, and each smoothed towards the level above (with the weight of 12 sites, as the junction lab does):
  - rate per 1,000 homes, by zone mix;
  - presence: the chance a settlement of a given size has at least one, as a logistic curve fitted on settlements wholly inside the place;
  - catchment: the distance from homes to the nearest site (median and 80th percentile), straight and by street;
  - spacing: the distance to the nearest site of the same kind (5th and 50th percentiles);
  - context: the binned features of §3.6 at sites, against random points of the same zones;
  - size: site areas (cemetery m² per home, car-park bays per anchor kind, courts per tennis club).
- **Checks.** `--eval` leaves one place out at a time and scores how well the learnt context tables predict where its real sites stand, against the hand priors. This works like the adjacency lab's held-out score (nats per site, higher is better). `--report` prints rates and presence by style. `--places a,b` reads some places only, without writing. `--homes` writes PNGs of the homes index beside real footprints × storeys, to check the shape of §3.2 by eye.
- **Bias.** OpenStreetMap maps some kinds unevenly: playgrounds, crossings and bus stops are often missing. Rates for those are floors. The report flags a place whose count is far below its style's median, and Amenities is there to raise them.

---

## 5. Civic buildings

### 5.1 Schools

- **How many.** Primary schools by covering, with the learnt walking catchment. Secondary schools by presence in towns. A pinned school is supply.
- **Where.**
  - Candidates are runs of lots (`onLots`, frontage from `PINNED_FRONT.school`) and sites of their own (`ownSite`) in suburbs, rows, blocks and old town.
  - The existing rule becomes a strong preference: beside a park, with its pitch inside (`pitchBy()`).
  - Schools prefer a minor or tertiary street within 150 m of a main road, away from works. This follows Perry's neighbourhood unit, with the school at the middle of its walk.
  - In old town and perimeter blocks, a school takes one street side of a block with its yard in the courtyard, where the courtyard is clear.
- **Picture.** A flat-roofed hall and yard are paler than terraced rows: tone gain, plus outline fit for the yard's rectangle.
- **Brings.** A pitch: in the park, or on its own ground for a secondary school, with a running track where it fits. A crossing at the gate. A bus stop for a secondary school.

### 5.2 Places of worship

- **How many.** Presence per village, and covering in towns. The style already decides the building (church, mosque or temple). The lab decides how close they stand. A North American main street can carry several churches a block apart, where a European parish keeps 350 m or more.
- **Where.** Today's rules become preferences:
  - beside a square (strongest);
  - in the oldest fabric (old town, then rows, blocks, suburbs);
  - on a corner of main streets, or at the head of a long straight street;
  - facing a park.
  
  A village church prefers a site with room for its churchyard. The parish grid (salts 14066/14067), the street-chapel roll (14709) and `parishChurch()` become cases of the covering: a street chapel is the small form where no run of lots is long enough.
- **Picture.** A steeple cue (§3.7): a short, thin, dark upright line (`ridge` −1 with `dir` within 20° of vertical), as long as the projected spire. The church goes where its spire's tip would fall on that line. `churchTone()`'s check (no spire into reserved paper or near-white highlights) applies to every church.

### 5.3 Town halls

- **How many.** One per settlement where the style's presence curve says so (some styles give every village one), never two. A pinned hall is the only one in its settlement, as today.
- **Where.** On the settlement's own largest square, or else nearest its own core. A village hall stands beside its church or green. A hall without a square gets a pocket square in front (§8.1), flag and all (`town_hall` point).

### 5.4 Hospitals

- **How many.** Presence by homes, fractional by seed (§3.4), at least 3 km apart. This replaces the conversion of a quarter of the large apartment blocks (salt 14700). Drawings will have far fewer hospitals, which is what real towns have.
- **Where.** A site of its own (`ownSite('hospital')`) on a primary or secondary road, between core and edge, never on old-town lanes. It comes with a car park and an ambulance (the renderer's seven in ten). Large ones get the helipad on the roof.
- **Picture.** A broad dark mass: the tone gain of a slab of four to six storeys.

### 5.5 Fire stations

- **How many.** Covering by drive: distance along the street graph (Dijkstra from each candidate's node), not straight-line distance. Villages above the presence threshold get a small two-bay station. This replaces the 4.5% roll (salt 14701).
- **Where.** A site of its own, beside a tertiary or busier road, within 60 m of a junction. It has a 12 m apron in front, clear of the verge, where the renderer puts its engines. Never on lanes or pedestrian streets.
- **Placer.** `pinnedSite()` gains a `fire` use (a flat hall of 2–4 bays). The building takeover the fire pin uses today stays as the fallback. The fire pin moves to the layout stage, so pin and town share the placer.
- **Brings.** Higher odds of traffic lights at the nearest main junction (§7.5).

### 5.6 Cemeteries

- **How many.** By presence: villages whose churchyard is too small, and towns, plus a rate per homes. Size from the learnt m² per home, between 0.3 and 4 ha.
- **Where.** Preferred at the old edge (§3.3) or the settlement's edge, on a road, next to park, wood or meadow, and never in works. Over 1 ha it gets a chapel at its gate (a small worship building), a car park, and trees round its edge. `treesOf()` already plants churchyards and extends to cemeteries.
- **Picture.** Headstones lay down a mid tone in fine dots, darker than a park and lighter than houses. Tone gain comes from the calibrated cemetery material.
- **Placer.** `openSite` with a range of sizes, largest first. `SITE_SIZE.cemetery` becomes a range.

---

## 6. Recreation

### 6.1 Sports grounds: football pitches and running tracks

- **How many.** By presence per settlement (villages from a few hundred homes in European styles, as the lab finds), and more per homes in towns. A town's largest ground gets a running track beside its pitch, or round it once the renderer can draw both on one site.
- **Where.** At the settlement's edge, or in a large park, on open ground that a road reaches and clear of houses. It comes with a car park. The pin's sizes stay: 58 × 38 m, or 42 × 28 m where space is tight, and a 90 × 44 m track.
- **Picture.** A pale green rectangle of about 3 : 2. The pitch takes the rectangle's direction (§3.7).

### 6.2 Courts

- **Tennis** comes as clubs of 2–6 courts side by side, at the edge of suburbs or in parks, with a car park. `addSite()` gains a row of courts.
- **Basketball** goes in the parks of blocks and towers districts, on open ground between towers, and in school grounds.
- The lab's `sport` tags give each style's mix. The single courts beside park paths stay, at the lab's rate in place of today's rolls.

### 6.3 Swimming pools

- **How many.** Presence by homes, and more in warm styles if the lab says so.
- **Where.** In a park or beside the sports ground, with a lawn and a learner's pool. Or as a lido on a lake or river shore beside sand.
- **Picture.** A pale rectangle in green. When colour counts, a pale blue one fits better.

### 6.4 Playgrounds

- **How many.** Covering the homes within a short walk.
- **Where.**
  - Parks, through today's `parkSites()` placer.
  - Courtyards of perimeter blocks: `Block.court` of 1,000 m² or more. `treesOf()` keeps clear of the site.
  - Open ground between towers.
  - School grounds.
  - Lots too awkward to build well.
  
  Playgrounds are small, so they are ranked by what real towns do and the tone gain hardly counts. They are placed only where `LOD` lets them show.

### 6.5 Campsites

- **How many.** Per length of shore and wood edge in open country, by style.
- **Where.** On meadow within 300 m of a shore or beach, or along a wood edge, at least 200 m from built land, reached by a minor road or track, at least 1.5 km apart. The `verge` placer runs with open sites, as the pin does. This replaces the meadow-track roll (salt 14706).

---

## 7. Streets and shops

### 7.1 Bus routes and stops

- **Routes.** Lines along the busiest streets, which the betweenness ranking of §10.5 of the image-mode plan already finds: from the edge of the plan through each core and out again. Loops run into suburbs wherever many homes are more than 400 m from a line (a covering over routes, not points).
- **Stops.**
  - Along each line at the learnt spacing, on the far side of junctions.
  - Pulled to within 80 m of a school, hospital, square, town hall, station or sports ground when one is near.
  - In pairs on both verges, staggered by 20–40 m, kept 20 m from junctions and 15 m from crossings.
  - Stops with the most homes within 300 m, and stops at anchors, get `shelter: true`. The others keep the renderer's three in four.
  
  This replaces the 24% roll at 150 m (salt 14705).
- **Brings.** A crossing between the two stops of a pair (§7.5).

### 7.2 Petrol stations

- **How many.** By rate per homes and per kilometre of primary and secondary road, at least 800 m apart.
- **Where.** On a primary or secondary road near the settlement's edge (the roads into town), or by a roundabout or main junction. They can stand in suburbs, works or meadow, wherever there is room for the forecourt (`WAY_SITES.fuel`). A village on a through road gets one above the presence threshold. This replaces the works-only roll (salt 14704).

### 7.3 Car parks

- **Where people drive to.** Each anchor brings a number of bays, learnt per kind: town hall or main square, station, hospital, school (a few), sports ground, pool, cemetery, campsite, beach, high street. The car park stands within 150 m of its anchor, off a street that isn't a lane or pedestrian street. The high street's car park goes at the edge of the old core, not inside it.
- **Size.** `parkingSites()`' `place()` gains one to three aisles of 24 × 17 m, as the bays require.
- **Works** keep a rate per area, from the lab instead of the 16% roll (salts 14750/14751).
- **Picture.** A pale, flat patch with fine marks, close to a square's material.

### 7.4 Shops

A hierarchy, as real towns have it:

- **The high street** per core, as `shoppingStreets()` makes it today.
- **Local parades**: 3–8 shop fronts on a run of terraces or flats at a tertiary or busier junction, about one per 2,000 homes outside the core.
- **Corner shops** at junctions in rows, in the styles where the lab finds them.
- **Shops round squares.**
- **Ground floors** along primary roads in blocks near the cores.

The `frontage` placer (`pinShop()`) keeps a shop facing the viewer. When colour counts, warm built areas lean a little towards shop fronts, whose awnings add warm stripes.

### 7.5 Roundabouts, traffic lights and crossings

The learnt rates stay as they are. On top of them:

- **Traffic lights.** Their odds rise at main junctions within 150 m of a fire station, hospital or secondary school, and along the high street.
- **Crossings.** They come at school gates, between the two stops of a bus pair, at park gates where a path meets a street, along square frontages, and at the learnt spacing along the high street. Each keeps the existing rules: 45 m apart, clear of junctions, bridges and sheet gaps.
- **Roundabouts.** Their odds rise where a main road enters a settlement and at junctions of five or more arms. A pale disc or ring of the learnt radius, projected and centred within 15 m of a junction, multiplies the odds by up to `1 + 9 · Likeness · cue`. The More roundabouts slider multiplies on top.

Roundabouts change the street graph, so they stay inside `streets()`, which already reads the zones (settlement edges) and the target (cues). Lights and crossings that anchors draw are added afterwards by `controlsNear()` in `image-junctions.ts`, which appends to `Town.controls` under the same rules.

---

## 8. Monuments and keeps

### 8.1 Fountains and statues

- **Squares** keep the renderer's own monument.
- **New pocket squares with a monument**, through the `inSquare` placer:
  - at the head of a straight street of 200 m or more that ends in a T, closing the view;
  - at the fork of a Y in old town;
  - in front of a town hall or church with no square.
- **A fountain where three or more paths cross** in a park of a hectare or more.
- **A monument on a large roundabout island**, in the styles where the lab finds them there. This needs the renderer to draw a monument on the island instead of its tree. The fountains entry claims the strokes.
- **A memorial beside the village church**, where the style has the habit.
- **Picture.** A small dark spot in a pale area, of the monument's size.
- **Data.** `squareMonuments[].pin` becomes optional, so a monument the town placed carries no pin id.

### 8.2 Castle keeps

- **How many.** Presence per area, by style, from the lab (`historic=castle` per km² of each style's places). Only where the town has old fabric, at most one per 3 km.
- **Where.** The courtyard keep stays. A keep can also stand on a site of its own at the edge of the old town facing open land, by water or on a park's edge, with the pin's placer (`ownSite('castle')`).
- **Picture.** A compact dark mass of the keep's size near the old town.

---

## 9. Ground

### 9.1 Orchards and vineyards

- **How many.** Each style's share of farmland from the lab's land cover, in place of the fixed 12% and 11% roll in `patchwork()`. A style whose places have no vineyards gets none.
- **Where.**
  - Orchards ring villages: parcels within about 300 m of a suburb or rows edge are likelier.
  - Vineyards come in runs: a parcel beside a vineyard is likelier to be one, and strips share their crop more often than not.
- **Picture.**
  - Rows: high `coherence` with ridges at the vineyard's row spacing on paper make a vineyard, with its rows along `dir`.
  - A dotted mid tone makes an orchard.
  - Tone gain uses the orchard and vineyard materials, calibrated as covers.
  - Crop pins win, as now.

### 9.2 Marsh and scrub

- **Marsh** widens at the ends of lakes, on the inside of river bends and along streams through meadow (`Town.streams`). It stays narrow on sea coasts. Where the picture is bluish green or mottled near water, the margin widens.
- **Scrub** also grows round rock and quarries, along railway lines through meadow, and on rough ground between fields and woods. It grows more in dry styles, by the lab's shares. A mottled, mid-dark green in meadow asks for it.

### 9.3 Rock and quarries

Outcrops and quarries come at each style's learnt rate: more in the Alpine and Nordic styles. The fixed pit roll and 120 m outcrop grid in `rockSites()` give way to those rates. A grey, low-chroma, strongly textured patch in meadow asks for an outcrop there.

### 9.4 Allotments, and what zoning already does

Parks, woods, water, squares, fields, meadow, sand and allotments are zoned from the picture, with neighbour costs learnt from real towns. The planner leaves them alone. One later step, once the lab has their context: small allotment sites, under zoning's 0.5 ha minimum, along railway lines and rivers in rows and blocks districts, where zoning left a sliver of meadow or park.

---

## 10. Settings, interface and catalogue

- **Amenities** (`imageAmenities`, 0–2, default 1) sits in the Pins section, above the pins, since it sets what the town adds beside them. Its hint reads *How many schools, shops, pitches and other facilities the town provides on its own. 100% is as real towns of the style have them.* It goes in `Settings`, `DEFAULT_SETTINGS`, `NumberKey` and `FORMAT`, and in `LAYOUT_KEYS` and `BUILD_KEYS` so masks can set it. A mask at 0 keeps an area clear of the town's own facilities.
- **What the town placed.** The worker returns the town's own sites with `done`, as kinds and positions in fractions of the picture (`toImage()` on `cam.sx/sy`). The pin panel lists them by kind. A switch shows them on the preview as faint markers, in the palette DESIGN.md allows. Selecting one offers **Pin it**, which adds a pin of that kind on the spot, so the site stays wherever it is put even when other settings change.
- **Catalogue.** Each entry's `how` line says how image mode chooses its sites. The counts the catalogue dialog shows already include them.
- **Not built here:** a pin that bans a kind from an area. A mask with Amenities at 0 does most of that. §14 asks.

---

## 11. Changes to existing code

| File | Change |
| --- | --- |
| `src/image-siting.ts` (new) | Homes, settlements, budgets, candidates, `prefer()`, the greedy choice, `Supply` |
| `src/image-cues.ts` (new) | `fit()`: tone gain, outline fit, signatures, cue points |
| `src/image-amenity-data.ts` (new, generated) | Learnt rates, presence curves, catchments, spacings, context tables, sizes |
| `lab/amenities.ts`, `lab/amenities.mjs`, `lab/amenity-places.ts` (new) | The amenity lab (§4); `npm run amenities` in `package.json` |
| `lab/calibrate.ts`, `src/image-tone.ts` | `--sites`: swatches of each site kind; a `SITE_MATERIALS` table beside `MATERIALS` |
| `lab/likeness.ts` | An amenity report: per kind, the town's and the pins' counts, the rate against the learnt one, mean `fit` |
| `src/image-amenities.ts` | Placers take a point, a reach and an optional pin id; hospitals leave `civicSites()`; the rolls of §2 give way to the planner |
| `src/image-buildings.ts` | `landmarks()` keeps pinned placement; the town's own rules move to the planner; `pinnedSite()` gains `fire` and a cemetery chapel; courtyard schools |
| `src/image-junctions.ts`, `src/image-streets.ts` | Odds from settlement edges and cues; `controlsNear()` for crossings and lights after the anchors |
| `src/image-ground.ts`, `src/image-rock.ts` | Crops and covers from style, setting and picture |
| `src/image.ts` | The sites sub-stage and its key; the order of §3.12; the town's sites in `Scene`; outcomes by id |
| `src/image-pins.ts` | The fire pin moves to the layout stage |
| `src/tiles.ts` | `squareMonuments[].pin` optional |
| `src/sites.ts` | A monument on a roundabout island |
| `src/settings.ts`, `src/app/model.ts`, `src/components/sections.tsx`, `src/image-masks.ts` | The Amenities setting |
| `src/worker.ts`, `src/app/renderer.ts`, `src/components/pin-panel.tsx`, `src/components/pin-layer.tsx` | The town's sites in `done`; listing, markers and Pin it |
| `src/catalogue.ts` | `how` lines |
| Docs | Notes in this plan per milestone; image-mode.md's notes on pins; testing.md (the amenity lab); README's "What it draws"; ui.md (Amenities, markers); AGENTS.md's map of the code (the new modules and `npm run amenities`) |

---

## 12. Testing

- **Unit** (`test/unit/image-siting.test.ts`, `image-cues.test.ts`):
  - homes and settlements on small synthetic zone grids;
  - open settlements take the rank of their densest fabric;
  - the greedy choice covers what it should and respects budgets, spacings and pins as supply;
  - it is deterministic, and ties break by position;
  - `prefer()` from a small hand table;
  - `fit()` scores a pale rectangle highest at its own position and direction;
  - signatures reject the wrong sign.
- **Drawing** (`test/render/image-auto-sites.test.ts`, on the code-made pictures):
  - every settlement over a rank's threshold has that rank's kinds;
  - per-kind counts lie within a band round the learnt expectation;
  - every site passes `plausibility()`;
  - a pinned school leaves no other school of the town's own within its catchment;
  - moving a pin in one corner leaves every site of the town's own more than three catchments away unchanged;
  - Amenities 0 leaves only pinned sites, and a mask at 0 clears its area;
  - a pin placed on a site the town chose (Pin it) reproduces that site.
- **A new picture** in `test/support/pictures.ts`, playing fields: pale rectangles and a pale ring on green beside a mid-grey town. At Likeness 0.6 its rectangles get pitches lying along them and the ring gets a track or roundabout. At Likeness 0 they don't.
- **Goldens.** Map goldens stay byte-identical: the planner runs only in image mode. Image goldens change at each milestone from S4. Read the diff, look at `test/out/*.svg`, and accept only when every change is meant. The likeness floors stay, and the calibration guard (§7.3 of the image-mode plan) must still pass. Where site materials shift the ink, rerun `npm run calibrate`.
- **Likeness lab.** For each milestone, compare named runs before and after (`--name`, `--compare`):
  - mean likeness must not fall by more than the layout's noise (about 0.3), and *follows* must not fall;
  - the amenity report's rates should sit near the learnt ones;
  - look at the close-ups: whether a school belongs where it stands can only be judged by eye.
- **Time.** The planner may add at most 150 ms to the structure at A3 1:2500 (about 1 s today). The lab reports it as its own step.

---

## 13. Milestones

Each milestone works end to end, with tests, and leaves map mode untouched. Sizes are relative.

**S0 Plumbing (M).**
- One placer per kind (§3.9). The pin code is refactored, with pins byte-identical.
- `Supply`, and pin outcomes by id.
- The sites sub-stage cache.
- `imageAmenities`, with today's rolls scaled by it, so the default is identical.
- The town's sites in `Scene`.
- The lab's amenity report.

*Done when* every golden is unchanged and the lab lists each kind's count, the town's and the pins'.

**S1 Homes and settlements (S).** §3.2–3.3, with a homes overlay in the likeness lab's zone view. *Done when* the test pictures' settlements and ranks look right by eye.

**S2 The amenity lab (M).** §4. *Done when* `--eval` beats the hand priors for most kinds and the tables are written.

**S3 The picture (M).** §3.7: site materials in `npm run calibrate`, tone gain, outline fit, signatures, cue points, and the playing-fields picture. *Done when* that picture's rectangles get pitches along them at Likeness 0.6, and cue detection costs under 40 ms at A3.

**S4 Civic buildings (L).** §5, with the greedy choice of §3.8 and the order of §3.12. *Done when* every settlement has the civic buildings its rank calls for, hospitals are rare, fire stations cover the town by street, and the lab's mean likeness holds.

**S5 Recreation (M).** §6. *Done when* villages have their pitch, towns their pool and clubs, courtyards their playgrounds, and campsites stand by water.

**S6 Streets and shops (M).** §7. *Done when* bus stops come in pairs along routes at the learnt spacing, car parks stand by what people drive to, and crossings mark school gates.

**S7 Monuments and keeps (S).** §8, with the renderer's island monument. *Done when* long straight streets end at monuments and castle keeps appear only in styles that have them.

**S8 Ground (M).** §9. *Done when* the styles' crop shares match the lab's and the playing-fields picture's rows become vineyards.

**S9 Interface and docs (M).** §10: the slider's control, the list, markers and Pin it; catalogue wording; the docs of §11; `npm run doctor`. *Done when* it has been checked in the browser on the lab's real pictures at 1:1000–1:8000, on one sheet and on several.

---

## 14. Decisions for you

The plan assumes the recommendation in each case.

1. **How many by default.** *Recommended:* real towns' rates at 100%. The alternative is a sparser default, closer to today's look. That is simpler to accept in goldens, but it leaves most kinds to pins, which is what this plan sets out to change.
2. **Fewer of some things.** Real rates mean far fewer hospitals (today a quarter of large apartment blocks) and bus stops twice as far apart. *Recommended:* yes; the slider gives them back.
3. **Rates over the whole town, or what shows.** *Recommended:* rates over the plan, with a bonus for sites that show and fractional presence by seed (§3.4). The alternative guarantees at least one of every civic kind on every sheet. That makes busy drawings, and towns no one would believe at 1:1000.
4. **How far the picture may push.** *Recommended:* cues only rank sites the budgets and hard rules already allow, weighted by Likeness, and can at most double a kind's count. The alternative lets a picture of ten white rectangles make ten pitches. That is closer to the picture but a strange town.
5. **The town's sites on the preview, and Pin it.** *Recommended:* yes, in S9.
6. **One slider or several.** *Recommended:* one Amenities slider, which masks can set. The alternative is a slider per group (civic, recreation, streets, ground), which is more control but more panel.
7. **A pin that bans a kind from an area.** *Recommended:* not yet. A mask with Amenities at 0 covers most cases. Add it if you find you need it.
8. **Overpass in the lab.** *Recommended:* yes, one cached query per place, dev only, as the junction lab does. Nothing changes at run time.

---

## 15. Risks

| Risk | What we do about it |
| --- | --- |
| Clutter: every kind everywhere | Budgets from real towns, learnt spacings, the LOD rules, and the slider. Close-ups judged by eye at every milestone. |
| Likeness falls | The picture's fit is part of every choice. The lab compares each milestone, and the goldens keep their floors. |
| OpenStreetMap under-maps some kinds | Their rates are floors and the lab flags thin places. The slider raises them. |
| Real rates leave fine-scale drawings bare | Open settlements take the rank of their fabric, fractional presence gives a chance of each kind, and sites that show score higher. |
| A pin edit reshuffles the town | Values are local (§3.10), and a test holds it. |
| Layout gets slower | A 150 ms budget, lazy greedy, summed-area tables, and the sites sub-stage so streets aren't redone. |
| Cues find nonsense (eyes in a portrait become pools) | Cues must match size, aspect and sign; they only rank allowed sites; Likeness weights them; and they can at most double a kind's count. |
| Pins and the town's own sites drift apart | One placer per kind, and a test that pinning a site the town chose reproduces it. |
| The homes index is wrong | It is used the same way in the lab and in drawings, so its scale cancels out. `--homes` checks its shape against real footprints. |

---

## 16. References

- W. Christaller, *Die zentralen Orte in Süddeutschland*, Gustav Fischer, Jena, 1933: central places, and which services a settlement of each rank has (§3.3, §7.4).
- C. Perry, *The Neighborhood Unit*, in *Regional Survey of New York and Its Environs*, vol. 7, 1929: a neighbourhood sized to the walk to its school (§5.1).
- S. L. Hakimi, *Optimum Locations of Switching Centers and the Absolute Centers and Medians of a Graph*, Operations Research 12(3), 1964: facility location on a network (§5.5).
- R. Church and C. ReVelle, *The Maximal Covering Location Problem*, Papers of the Regional Science Association 32, 1974: placing a budget of sites to cover the most demand (§3.8).
- M. Minoux, *Accelerated Greedy Algorithms for Maximizing Submodular Set Functions*, in *Optimization Techniques*, LNCS 7, 1978: the lazy greedy (§3.8).
- T. Lindeberg, *Feature Detection with Automatic Scale Selection*, International Journal of Computer Vision 30(2), 1998: blob detection in scale space (§3.7).

---

## 17. Places of work and transport

S10 brings five more kinds from the catalogue under the same principles: each is a pin, placed by one placer that the town's own sites use too, in numbers that follow the land, the style and Amenities, and where the picture wants it as far as Likeness lets it count.

### 17.1 Farms

How many farms work the land differs less between countries than where the farmers live. Where farms stand on their own land (Britain, Scandinavia, the Alps, the Low Countries, North America and Australia), the farmsteads are spread over the fields; where farmers live in nucleated villages (central and eastern Europe, much of France and the Mediterranean, East Asian and tropical villages), there are few out in the fields, and the farmyards are in the village. Image villages have no farmyards among their houses, so in those styles the farms stand in a belt of barns round the village's edge, as the barn quarters (Scheunenviertel) and the farmsteads moved out of the village after the land reforms do. Each style has hectares of open land per farmstead (`FARM_HA`), smallest on the small holdings of the Low Countries and the Alps and largest on the vast ones of Australia and the dry countries. Farms follow Amenities, so the slider reaches from none to about the old roll's density at 200%.

Since S11 the villages of those styles also show their farmyards: a share of street sides are farmhouses, each with a barn across the back of its yard, so their barns make the range behind the houses that street and green villages have. A street side decides for all its houses, as one family's holdings ran along a street.

### 17.2 Quarries

Quarries keep the style's rate of S8. A pin cuts a pit beside the road or track nearest it; out in open meadow it brings a farm track of its own, as real pits do.

### 17.3 Harbours

Every settlement that meets open water of some size has somewhere to tie up a boat; towns and cities have a proper harbour, and seafaring countries build them more readily. A harbour is jetties out from the shore, reached by a path from the street and joined by a quay, with boats alongside: what reads as a harbour on paper at 1:1000–1:4000. Its rate per settlement is a presence kind (§3.4) by rank and style, at the shore nearest the core, since harbours are where towns began. Harbours follow Amenities.

### 17.4 The village station

The village line keeps its one station near the main core. A pin moves it: the frontages near the pin take the place of those near the core. Rail pins on the edge of the drawing set where the line leaves the sheet instead of the bearing the town rolls; two make it a through station between them, and the town's street tram gives way where the line would cross it. The railway belongs to the street plan, so it doesn't follow Amenities.

### 17.5 Factory chimneys

Chimney stacks were the mark of steam power, so towns that industrialised early keep more of them: Britain, the Ruhr and Silesia, northern France and the old industrial towns of the east. Image mode now decides each works hall's stack itself, by the style's share of the large halls and Amenities, and the renderer follows that choice. A pin puts one on the hall nearest it.

---

## 18. Airfields and ferries

### 18.1 Airfields

Every region has its small airfields, but how many differs a great deal: most North American and Australian towns of a few thousand people have a municipal airport, while in Europe an airfield or gliding site serves a whole district. An image town's airfield is a small one, a runway with an apron of light aircraft and hangars, on a broad stretch of open fields or meadow well clear of the town, reached by its own road. It is a presence kind (§3.4) by the homes it serves and the style, times Amenities, and it leans to the paler parts of the picture, since an airfield is mostly open ground. Most drawings have none; the slider and the pin bring them.

### 18.2 Ferries

Ferries cross where a road meets water on both banks and no bridge is near, which is why they survive on wide rivers and lakes. The town's own keep to that rule, and a pin chooses the crossing.
