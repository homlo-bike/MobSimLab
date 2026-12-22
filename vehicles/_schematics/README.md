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
- Cab A (or the bus front) on the **left**, so the vehicle runs to the left. The near side is shown:
  for buses, the side with the passenger doors in a right-hand-traffic country unless the vehicle is
  built for left-hand traffic.
- Draw the **whole unit** as the catalogue lists it (all cars of a 16-car train), to scale. The app
  scrolls long trains sideways; it never stretches a drawing.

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

## Style

Flat, simplified side elevation, like a fleet diagram. Same look for every vehicle:

| Part | Fill | Stroke |
|------|------|--------|
| Body outline | livery colour | `#1f2933`, 30 |
| Window glass, windscreen | `#1f2a36` | none |
| Doors | `#3a4656`, leaf outlines `#cfd4d9` 40, centre line `#111111` 25 | |
| Door threshold marker | `#e8b400`, 40 high, at floor height | |
| Bogie frames, underframe, skirts | `#3a3a3a` | none |
| Wheels | `#1b1b1b`, hub `#8a8a8a` | none |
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
- Transparent background: the app sets the drawing on a light panel in both light and dark themes.
- Allowed elements only: `svg`, `title`, `g`, `path`, `rect`, `circle`, `ellipse`, `line`,
  `polyline`, `polygon`, `defs`, `clipPath`, `use`. No `script`, `image`, `foreignObject`, `style`,
  `text`, event attributes or links to other files.
- Give the root `<svg>` a `<title>` with the vehicle's catalogue `name`.

## Assumed parts

Most drawings mix measured values with guesses. The drawing itself does not mark guesses; instead the
`note` (below) lists what was assumed, in one or two plain sentences, for example
"Door, bogie and window positions and the livery are assumed; section lengths estimated from photos."
The note is kept with the catalogue for reviewers; the app does not show it.

## Registering a drawing

Point the vehicle at the file with a `schematic` record:

```json
"schematic": {
  "file": "vehicles/_schematics/skoda_15t-forcity-prague.svg",
  "author": "MobSimLab contributors",
  "licence": "CC-BY-4.0",
  "created": "2026-12-22",
  "note": "Section lengths, door and bogie positions, pantograph place and livery are assumed."
}
```

- Vehicles made by `tools/vehicles/convert.py` (they have a `legacyId`): add the record to
  `vehicles/_import/schematics.yaml` under the `legacyId`, then run `python tools/vehicles/convert.py`
  so the JSON picks it up. Keep the file sorted by `legacyId` to keep merges small.
- Hand-written vehicles: put the record in the JSON file.
- Then run the check:

  ```sh
  uv run --no-project --with jsonschema --with pyyaml python tools/vehicles/check.py
  ```

  It fails if the file is missing, misnamed, too large, uses a forbidden element, has an `id` that does not
  start with the file name or no `line-colour` shape, or its viewBox does not match the vehicle's length
  and height.
