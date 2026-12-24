# Vehicle side views

One side view per catalogue vehicle, shown in the line settings under the vehicle the line runs
(rail service lines and street lines), in the line's colour, with a 10 m scale ruler at the bottom left
and nothing else. Every drawing follows this spec so they look like one set and can
be compared at the same scale.

## File

- Format: **SVG** (plain SVG 1.1, UTF-8).
- Location and name: `vehicles/_schematics/<catalogue file name>.svg`, the same name as the vehicle's
  JSON file without `.json`. That name is also the vehicle's id in the app, for example
  `vehicles/tram/skoda_15t-forcity-prague.json` → `vehicles/_schematics/skoda_15t-forcity-prague.svg`.
- Only vehicles in the catalogue folders (`<mode>/`), not `_drafts/`.
- At most 60 KB per file. Round coordinates to whole millimetres.

## Scale and frame

- 1 SVG unit = 1 mm. No `width`/`height` attributes, only the `viewBox`.
- `viewBox="0 0 <length mm> <height mm>"`, using the catalogue's `length` and `height`. When the vehicle
  has no `height`, use 3 400 (bus, trolleybus, BRT), 3 700 (coach), 3 600 (tram, light rail),
  3 700 (metro) or 4 000 (other trains) and say so in the note (below).
- Rail top or road surface is the bottom edge (y = height). Wheels touch it. Nothing is drawn outside the
  viewBox: a lowered pantograph, roof equipment or trolley poles stay within `height`.
- **Rail vehicles with doors on both sides:** cab A on the **left**.
- **Single-ended rail vehicles with doors on one side only** (many trams): drawn from the door side, like
  road vehicles, so a tram for right-hand running faces **right** (cab A at the right edge).
- **Road vehicles:** drawn from the **door (kerb) side**, the side passengers board from. A vehicle built
  for right-hand traffic therefore faces **right** (front at the right edge); one built for left-hand
  traffic (UK, Ireland, Hong Kong, Singapore, Japan, …) faces **left**. A bus never shows doors on its
  driver's side.
- Draw the **whole unit** as the catalogue lists it (all cars of a 16-car train), to scale. The app
  scrolls long trains sideways; it never stretches a drawing.

## Ferries

Vessels (`vehicles/ferry/`) follow the same file, scale and style rules, with these differences:

- The **bottom edge is the keel** (or the lowest part of the propulsion) at the vessel's `draught`, and the
  vessel's `height` is from there to its highest fixed point, so `height` = `draught` + `airDraught` when both
  are known. Draw the hull below the waterline (`height` − `draught` from the bottom) in the underframe colour
  `#3a3a3a`, as bottom paint; draw no water line or water.
- Drawn from the **starboard side**, **bow to the right**.
- Instead of doors and running gear, draw the boarding gates or ramp openings that are visible from the side
  (door colours, threshold marker at deck level), and the propulsion that shows below the hull (thrusters,
  shafts, propellers, rudders, waterjets, retracted foils) in the wheel colours.
- Masts, radar scanners and aerials are roof equipment; keep them within `height`.

## Cable cars

Cabins (`vehicles/cable-car/`) follow the same file, scale and style rules, with these differences:

- The **bottom edge is the underside of the cabin** (floor pan or underbody) and the top edge is the top of
  its roof: makers dimension a cabin's `height` without the hanger, so the hanger, grip and rope above the
  roof are not drawn. Draw the hanger's foot on the roof in the roof equipment colours; draw no ground, rope,
  tower or station.
- `length` is the cabin's length in the direction of travel; drawn from the **door side**, direction of travel
  to the right.
- There is no running gear. Doors take the door colours, with the threshold marker at the cabin floor.
  Cabins have no `floorHeight`, so read the floor above the underside off the maker's drawing and give it
  in the note. Bumpers or rub rails that stick out past `length` are drawn inside the frame.

## What must match the catalogue

These are checked by `tools/vehicles/check.py` or by review, and must match the vehicle's JSON exactly:

- overall length and height (the viewBox);
- number of cars, sections or bodies (`consist.cars`) and articulations (`consist.articulations`);
- passenger doors per side (`doorsPerSide`; a double door counts as one door), in total over the unit;
- floor height at the doors (`floorHeight`): the door threshold sits that far above the bottom edge;
- axle positions when the vehicle has `consist.axlePositions`;
- current collection that fits `energySource` / `supplySystems`: pantograph for overhead supply,
  trolley poles for trolleybuses, collector shoes for third rail, exhaust or roof tanks for
  diesel, gas and hydrogen, roof battery packs for battery vehicles when the vehicle has them.

Everything else (where exactly the doors, bogies and windows sit, the nose shape, the livery) may be
taken from published photos and drawings **as reference only**: read facts off them (door spacing,
window count, nose length), then draw it yourself. Do not trace, import or embed any photo or
manufacturer drawing: the drawings are published with the catalogue under CC BY 4.0, and most photos
are CC BY-SA or all rights reserved.

## Research first

Before drawing anything, **search for the vehicle's schematics and technical information**, not just its
Wikipedia page. Photos come second. Look for, in this order:

1. **Dimensioned drawings and diagrams**: the manufacturer's type sheet or brochure, the operator's
   fleet or rolling stock documents, tender and procurement documents, homologation or rail authority
   registers, and published diagram books.
2. **Technical data sheets and articles**: manufacturer and operator pages, the trade press (for example
   Railway Gazette, Railvolution, Metro Report, Bus & Coach), and technical and enthusiast sites with
   measured drawings or fleet data (for example tramwayinfo, railcolornews, London Underground or other
   fleet databases).
3. **Photos from the side**: Wikimedia Commons, the operator, the manufacturer.

Wikipedia is a starting point for names and links, never the only source. Search in the vehicle's home
language as well as English. Use what you find for door, bogie, axle, joint and window positions before
estimating anything from photos.

Record every useful source in `references`, with the dimensioned drawing or data sheet first. At least one
reference must be a source other than Wikipedia or Wikimedia; `check.py` fails a drawing without one. When
a search finds no drawing, say so in the `note` ("no dimensioned drawing found; searched manufacturer,
operator, tender documents") and which positions were then estimated from photos.

## Sections

While researching a vehicle, also record how its body is split and where it runs on its wheels, in
`consist.sections`. The side view, the generated fallback drawing and the replay's top view (which bends
each section on curves) all read it, so the map and the drawing show the same vehicle.

List the sections from the front (cab A, or the driving end for a bus) back. For each one give:

| Key | Meaning |
|---|---|
| `length` | body length of the section, in metres |
| `wheels` | its own axles (road vehicles) or bogie centres (rail), in metres from the section's front; empty for a module hung between its neighbours with no wheels of its own |
| `joint` | how it joins the next section: `articulation` (bellows, each section on its own wheels or hung), `jacobs` (a bogie shared by both sections, centred under the joint and listed in neither), or `coupler` (separate cars). The last section has none. |

The section lengths plus the gaps at the joints equal `length` (each gap at most 1.5 m). Units coupled on
a line are added by the app, so record one unit. Take the numbers from dimensioned drawings or data sheets
when the search finds them (cite them as `sources`, `basis: cited`); otherwise read them off side photos
against a known length and mark them `basis: documented` with a `rationale` that says how. Add the record in
`vehicles/_import/additions.yaml` under the vehicle's legacyId (the numbers below only show the format):

```yaml
van-hool-exquicity-24-hybrid:
- field: consist.sections
  unit: m
  basis: cited
  value:
  - {length: 10.0, wheels: [1.9, 8.5], joint: articulation}
  - {length: 6.7, wheels: [4.8], joint: articulation}
  - {length: 6.7, wheels: [4.8]}
  source: {url: …, title: …, publisher: …, accessed: '2026-12-22', kind: primary}
```

Couplers or buffers beyond the end bodies count in the first and last sections, so the first section
starts at the front of the vehicle's length and the last one ends at its rear.

`check.py` fails sections that do not add up to the length, put a wheel outside its section, or miss a joint.
When the vehicle has a side view, it also compares the two (`tools/vehicles/side_view.py`): the same number
of body sections, each section's length and every bogie centre or axle within 0.15 m, with the joint gaps
taken from the drawing. Bodies are read from the clipped section groups (or unclipped `line-colour` rects,
polygons or paths at least 40 % of the drawing's height), wheels from the circles in the bottom 40 % of the
drawing, and bogies from the stroked `#3a3a3a` frames at wheel height around two or more wheels (else two
wheels within 3.3 m under one section, or within 2.5 m across a joint). Road vehicles and trams
may face either way; other rail vehicles are read with cab A at the left.

## One vehicle at a time

Each drawing is made **individually** for its vehicle, from its catalogue data, published dimensioned
drawings and data sheets, and photos used as reference. No shared templates, generators or a common body
with swapped numbers: two vehicles of the same mode must look as different as the real ones do.

The test is **recognition**: someone who knows the vehicle should identify it from the side view alone.
Before drawing, list the vehicle's distinguishing features (nose or front profile, windscreen shape,
window rhythm and sizes, door types and spacing, car-body joints, roof line and roof equipment, skirts,
bogie or axle layout, double-deck or articulated parts, lights) and draw each one. The `note` names those
features, so the reviewer can check them.

## Style

Flat, simplified side elevation, like a fleet diagram. Same look for every vehicle:

| Part | Fill | Stroke |
|------|------|--------|
| Body outline | livery colour | `#1f2933`, 30 |
| Window glass, windscreen | `#1f2a36` | none |
| Doors | `#3a4656`, leaf outlines `#cfd4d9` 40, centre line `#111111` 25 | |
| Door threshold marker | `#e8b400`, 40 high, at floor height | |
| Bogie frames, underframe, skirts | `#3a3a3a` | `#8a8a8a`, 25 on bogie frames and the underframe (so they read on the dark panel); skirts none |
| Wheels | `#1b1b1b`, hub `#8a8a8a` | rim `#8a8a8a`, 30 (so they read on the dark panel) |
| Roof equipment, pantograph, poles | `#9aa0a6`, lines `#222222` 50 | |
| Articulation bellows | `#444444`, folds `#222222` 18 | |

- Livery: the vehicle's `livery` colours (`primary` for the body, `secondary` for stripes or the lower
  body, `windows` if given). Without a `livery` record, use a neutral body `#e8eaed` with a `#5b6670`
  stripe; do not invent an operator's colours.
- **Line colour.** In the app the body takes the colour of the line it runs on. Give every shape painted
  in the main body colour `class="line-colour"` (the app replaces its `fill`) and every line drawn in it,
  such as window pillars, `class="line-colour-stroke"` (the app replaces its `stroke`). Keep the livery or
  neutral colour in the file as the fallback. Stripes, skirts, glass, doors and running gear keep their
  own colours. Every drawing needs at least one `line-colour` shape.
- **No text or measurements at all**: no labels, dimension lines, scale bars, logos, operator names or
  fleet numbers. The app adds the only extra, a 10 m scale ruler at the bottom left. No shadows,
  gradients or filters.
- Every `id` starts with the file name, for example `skoda_15t-forcity-prague-c0`, so drawings stay
  correct when several are put on one page.
- Transparent background: the app sets the drawing on the panel colour of the current theme (light or
  dark), with a ground line under the wheels, so the outline and running gear must read on both.
- Allowed elements only: `svg`, `title`, `g`, `path`, `rect`, `circle`, `ellipse`, `line`,
  `polyline`, `polygon`, `defs`, `clipPath`, `use`. No `script`, `image`, `foreignObject`, `style`,
  `text`, event attributes or links to other files.
- Give the root `<svg>` a `<title>` with the vehicle's catalogue `name`.

## Assumed parts

Most drawings mix measured values with guesses. The drawing itself does not mark guesses; instead the
`note` (below) lists what was assumed, in one or two plain sentences, for example
"Door, bogie and window positions and the livery are assumed; section lengths estimated from photos."
The note is kept with the catalogue for reviewers; the app does not show it.

## Visual review

No drawing is registered until a reviewer has approved it. The reviewer is not the one who drew it (another
person, or a separate Claude session or subagent given only the files below, not the drawer's reasoning).

1. **Render.** `node tools/vehicles/review_sheets.mjs <out-dir> <vehicle-id> …` writes one PNG per drawing:
   the drawing at 40 px per metre, the same at the app's scale on a light and a dark panel, and the
   catalogue facts it must match.
2. **Gather references.** The sources from [Research first](#research-first): dimensioned drawings and data
   sheets first, then side photos. The reviewer checks that the search went beyond Wikipedia and, when a
   drawing was found, checks positions against the drawing rather than a photo. Look at them; never trace
   or copy them. List the pages in `references`.
3. **Check.** The reviewer looks at the sheet and the references and marks each item pass or fail:

   | # | Item |
   |---|------|
   | 1 | Direction and side: double-sided rail vehicles cab A left; road vehicles and one-sided trams from the door side, facing the right way for their traffic side |
   | 2 | Length, height and proportions match the facts; nothing clipped at the edges |
   | 3 | Number of cars, sections and articulations, and where the joints sit |
   | 4 | Passenger doors: count per side as in `doorsPerSide`, and their positions and widths (single or double) as in the references |
   | 5 | Running gear: number and position of axles, bogies or wheels (Jacobs bogies under joints, a bus's axles under the right sections) |
   | 6 | Cab or front shape: flat, raked, rounded or a long nose, as in the references |
   | 7 | Windows: band height and rough number of bays; windscreen |
   | 8 | Roof and power equipment: pantograph(s), trolley poles, roof batteries or tanks, exhaust, as the energy source needs |
   | 9 | Floor height: door thresholds at `floorHeight`; low-floor vs high-floor look |
   | 10 | Style: spec colours, `line-colour` on the body, no text, reads well on both panels |
| 11 | Recognisable: every distinguishing feature listed in the note is drawn and matches the references; the drawing is not a generic or template shape, and a person who knows the vehicle would name it from the side view |

4. **Decide.** Approve only when every item passes (accuracy matters more than speed). Any fail: write what is wrong, redraw, render again and
   review again. After three rounds without approval, stop and ask Homlo instead of registering it.
5. **Record.** Add `references` and `review` (`result: approved`, the date, the number of rounds) to the
   `schematic` record. `check.py` fails a drawing without them.

When a reference photo cannot be opened (some sites refuse automated downloads), the reviewer uses the
other references and says in the `note` which items were checked against text only.

## Registering a drawing

Point the vehicle at the file with a `schematic` record:

```json
"schematic": {
  "file": "vehicles/_schematics/skoda_15t-forcity-prague.svg",
  "author": "MobSimLab contributors",
  "licence": "CC-BY-4.0",
  "created": "2026-12-22",
  "note": "Section lengths, door and bogie positions, pantograph place and livery are assumed.",
  "references": ["https://en.wikipedia.org/wiki/%C5%A0koda_15_T"],
  "review": { "result": "approved", "date": "2026-12-22", "rounds": 2 }
}
```

- Vehicles made by `tools/vehicles/convert.py` (they have a `legacyId`): add the record to
  `vehicles/_import/schematics.yaml` under the `legacyId`, then run `python tools/vehicles/convert.py`
  so the JSON picks it up. Keep the file sorted by `legacyId` to keep merges small.
- Hand-written vehicles: put the record in the JSON file.
- Register only after the visual review has approved the drawing (above).
- Then run the check:

  ```sh
  uv run --no-project --with jsonschema --with pyyaml python tools/vehicles/check.py
  ```

  It fails if the file is missing, misnamed, too large, uses a forbidden element, has an `id` that does not
  start with the file name or no `line-colour` shape, or its viewBox does not match the vehicle's length
  and height.
