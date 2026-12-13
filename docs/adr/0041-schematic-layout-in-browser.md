# ADR-0041: Schematic diagrams laid out in the browser first, LOOM kept for the large-network layout

- Status: Accepted (product owner, 2026-11-16); before that Proposed: built: Schematic tab with strip map details, symbols, water and areas
- Date: 2026-11-10
- Deciders: product owner, architecture
- Related: ADR-0025 (schematics with LOOM), FR-SCH-01..03, 06-gis §10

## Context

ADR-0025 generates schematics with LOOM (`topo`, `loom`, `octi`) run in the tool-runner, then edits the result
in an SVG editor. The tool-runner and a LOOM build are not there yet, while the Schematic tab is needed now:
a network map of the project's lines drawn schematically, a strip map per line with its connections, mode
layers, dragging and curves, and export (FR-SCH-01..03). The networks drawn so far are small (tens of
stations), and ADR-0025 already names a simpler octilinear layout as the fallback.

## Decision

1. **Lines.** The diagram takes every service line in the project: the railway tool's service lines, the street
   line tool's lines and the plugin tools' lines (cable car, ferry). Stops of different lines are one station when
   they have the same name within 400 m, or lie within 40 m. Each line belongs to a mode layer: Bus, BRT, Tram
   (with light rail), Metro, Regional rail, Long distance, Other (plugin modes).
2. **Layout in the browser** (`apps/web/src/features/schematic/layout.ts`). Stations start at their geographic
   place and are moved in a few hundred deterministic steps until every section runs at a multiple of 45°, is
   at least 0.7 of the typical section long, stations keep apart and no station sits on a section it does not
   belong to; a weak pull keeps the map recognisable. Nearly straight sections are then made exactly straight.
   Long runs without stops are shortened first (*Long runs without stops*, default at most 3 typical sections,
   or as on the ground): a longer section whose removal splits the network (an airport bus, the end of a
   suburban branch) is shortened by moving the whole part beyond it, so that part keeps its shape; the part
   moved is the one without stations the planner placed, else the smaller one. Sections in a loop are capped by
   the layout's springs. The idea of compressing empty runs comes from transit-map (juliuste/transit-map); no
   code is taken from it.
   A section that still is not at 45° is drawn as straight–diagonal–straight. The layout needs no server.
3. **Drawing.** Lines that share a section run side by side in a fixed order; corners between stations are
   rounded when *Round the corners* is on. Interchanges are white rings in ink, other stops white rings in the
   line's colour. Names take one of eight places around a station, chosen so they cover no other name, station or
   line where possible. The station name size is a setting of the diagram (10 to 32 px of the drawing,
   13 by default) and is kept in the exports.
4. **Edits are kept with the project** as the drawing kind `schematic`: stations the planner moved (metres from a
   fixed origin, so they keep their place when lines are added), name places, the layers switched off and the
   three switches (straighten, round corners, snap while dragging). The automatic layout runs around the moved
   stations. *Reset layout* forgets the moves.
5. **Strip map** per line: the stations in order on a straight band, with the other lines at each station as
   coloured labels.
6. **Export** as SVG (stand-alone, presentation attributes only), PNG (twice the screen size, more when needed
   for names of at least 10 px, within 8,192 px a side) and the browser's print dialog for print and PDF on the
   smallest A paper (A4 to A0) on which station names print at least 7 pt. When names still come out smaller,
   the tab says so. The diagram carries the project name, a legend of the lines and a footer.
7. **Station features and statuses.** Facilities (step-free access, ramp, lift, escalator, tactile paving,
   toilets, bike parking) are recorded where stations are made: in the railway tool's station panel and on street
   line stops in Create (`features` on the station or saved point). A special status (central station, central
   bus station, airport, seaport, park and ride, hospital, university, stadium) is given in the Schematic tab,
   per diagram station, and saved with the schematic. Both are drawn as symbols (a white glyph on a disc: ink for
   statuses, blue for features) on the network map, the strip map, the legend and the exports; *Status symbols*
   and *Station feature symbols* switch them off. Clicking a station opens a pop-up next to it (Esc, a click
   outside or × closes it) with its stops, platforms, the lines that call there (each opens its strip map), its
   features, its status, its name place and a name rotation (−90° to 90°) for long names. Clicking a line opens
   its strip map.
8. **Water** for orientation: `GET /api/street-network/water?bbox=` returns sea, lakes and rivers from
   OpenStreetMap for a box of at most 1° a side (natural=water, riverbank, reservoir, river and canal centre
   lines, and the sea closed from the coastline, land on its left), simplified to about 1/1500 of the box and
   without areas under 1/20000 of it, cached like the street tiles. The browser asks for the stations' box with a
   margin and bends the water with the stations: each point moves by the stations' moves, weighted by the
   inverse square of the distance, so a river stays between the stations it runs between. Rivers are drawn
   schematically by default (*Draw rivers at 45° steps*): the bent pieces are joined, arms shorter than 1.5
   typical sections and channels running alongside a longer river are dropped, the bends are simplified and
   each part runs straight–diagonal–straight like the lines, bending the way round that keeps farther from
   the stations. Water is drawn under
   the lines and can be switched off; it is not saved with the project.
9. **Tariff zones and landmarks.** Planners draw areas on the network map by clicking corners, give them a
   name, a kind (tariff zone, dashed outline; landmark such as the old town, solid outline) and a colour, and can
   drag the corners later. Corners are saved in the diagram's own metres (like moved stations), so an area stays
   where it was drawn on the diagram.
10. **Strip map details**, drawn in the SVG so they export: vehicles in service, headways in the peak and
    off-peak, first and last departure, round trip, length, average speed (distance over driving time) and the
    step-free stations (every stop or platform with step-free access, a lift or a ramp); the lines to change to, grouped by mode (one row per mode with a mode sign, wrapping, stations 150 px apart instead of 110 when one has more than five) with the shortest walk to each mode; the walk to change
    (straight distance × 1.3 at 4.5 km/h, at least 60 s, plus 60 s per level, the journey planner's
    settings); the estimated driving time between
    each pair of stops (without the stop itself: street lines from the routed legs, plugin lines from their runs,
    rail lines from the published timetable; where none is known yet, a rough time marked "~" from the
    straight distance × 1.15 and the mode's central top speed and acceleration from the assumption library,
    accelerating and braking at the same rate, left out of the average speed); what each section runs on (underground, street level, elevated,
    ramp; rail from the built track's levels, sampled along the line between the stations; street lines on the
    street, cable cars in the air, ferries on the water); and the ground along the line from the terrain
    service, sampled every 50 m (further apart only beyond 19 000 samples) along the routed street, the built
    track between the two stations, or else the straight line. The profile is a side view of the ground as if sliced along the line: length and height to the same
    scale, with no axes, as long as the band above, earth-coloured, with the stations marked on the surface.Under
    it, each section's gradient: the average (rise over length, in running direction) and the steepest between
    neighbouring samples. Rail figures need drawn track: until then they show as –. Street lines run at half their headway in
    the peak, as in the journey planner.

## Consequences

- The Schematic tab works without the tool-runner, offline and in view-only projects.
- For large networks (hundreds of stations) the in-browser layout is slower (the spacing step is quadratic) and
  less tidy than LOOM's. LOOM in the tool-runner stays the plan for that; its output would become the start
  positions, and the planner's moved stations stay as they are.
- Water costs one Overpass request per new box; it is cached on the server and skipped when switched off. A
  network wider than 1° gets the water of its central degree only.
- The water is bent, not laid out: on a strongly straightened map a lake can overlap a line. Planners can
  switch water off or move stations.

## Amendment 2026-12-13: drawn at once, shared corridors and Berlin-style stations

Requested by the product owner, with the BVG network maps as the reference.

- **Drawn at once.** The Schematic tab no longer waits for the railway's Calculate: the network map is drawn from
  the service lines as they are (railway lines, street lines, cable cars and ferries). Only the strip maps' rail
  details (driving times, levels, track lengths) come from the railway as last calculated; while the rail engine
  works them out the console says so. Whether results are out of date is said in the console, not on the tab.
- **Moves like the maps.** Drag pans, the wheel and two fingers zoom about the pointer, and the +, − and fit
  buttons sit top right as on the maps.
- **Shared corridors** (`corridors.ts`). A line is drawn through the stations it passes without stopping when lines
  of the same kind (rail with rail, buses and BRT on the street, trams) stop at them along a way at most 20 %
  longer than the straight line (and, for a routed street line, within 150 m of its route). An intercity from
  Daraa to Damascus runs beside the regional line through its stations instead of straight across. On a shared
  section the lines that stop more often run together and the ones that pass run on the outside; along a run of
  sections without branches every line keeps its side.
- **Station marks** (`marks.tsx`). A stop of one line is a tick in the line's colour, pointing away from lines that
  pass; where several lines stop, a white bar outlined in ink spans them, and lines that pass run beside it; lines
  meeting from different directions get a bar each, joined. Names of stations where modes meet are bold.
- **Laid out by LOOM on the server** (`loom.ts`, `apps/api/src/schematic-layout`). The product owner judged the
  browser's layout too messy and chose LOOM (ad-freiburg/loom, GPL-3.0), built into the image from a pinned
  commit and run as separate programs: `loom` orders the lines on shared sections and `octi` puts the stations on
  an octilinear grid (heuristic mode, no ILP solver). The tab sends the stations (where the quick layout starts
  them, long runs shortened), the sections with their lines and the stations each line passes; the server runs
  one layout at a time and keeps finished ones by their input. N1 takes 0.1 s, the Damascus network (489
  stations) about 25 s. The map is drawn at once with the quick layout; LOOM's places replace it when they come,
  scaled so a typical section is as long as on the ground, and are saved with the project (`SchematicDoc.loom`)
  for the input they were made for, so the static viewer draws them too. Stations the planner moved stay where
  they put them. A line that moves over in a bundle steps across at the station instead of slanting over the
  sections either side.
