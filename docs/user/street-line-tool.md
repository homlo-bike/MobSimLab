# Street line tool

Draw bus, BRT, trolleybus and intercity bus lines on the street network. The layout follows the line and track drawing mockup. The design is in [ADR-0029](../adr/0029-street-service-line-authoring.md) and [ADR-0031](../adr/0031-street-routing-in-browser.md).

## Start

1. Click **Street line** in the top bar. The tool palette appears on the map and the line panel on the right.
2. Zoom in to street level (zoom 13 or closer). The streets for the area on screen load by themselves, and more load as you move the map. There are no files to load. You need to be signed in. Street data © OpenStreetMap contributors, ODbL.
3. Pick the **mode** at the top of the panel (Bus, BRT, Trolleybus or Intercity bus) and give the line a **name**. The line takes the mode's colour, and the route is recalculated with that vehicle's rules. The vehicle list offers the catalogue vehicles the project uses (**Project preferences → Vehicles**) and the project's own vehicles ([own vehicles and fleet](vehicles-and-fleet.md)).

## Saving

The line is saved with the project a moment after each change; there is no Save button. Beside the project name the top bar says **Saving…**, then **Saved**. If the connection drops it says **Not saved yet · trying again** and keeps trying; the browser warns you before you close the page with changes not yet saved. Owners and Editors save; Commenters and Viewers see the project as it was saved.

When you open the tool again, the map moves to the line and shows its saved route as it is; the route is not worked out again. It is worked out again when you change the line (its points, vehicle or routing rules, for example) or press **Recalculate**. When something the route depends on has changed since it was saved (a street layout in GIS, traffic delays, depot gates, level crossings or the routing rules), the line keeps its saved route and a notice says it is **out of date**, with the **Recalculate** button. Changes to the OpenStreetMap streets alone do not raise the notice; they take effect the next time the line is worked out. The Simulator's journey planner rides the saved line even before you open the tool.

Three kinds of line are worked out again on opening without asking: a line saved before routes were saved with the line (it is worked out once and opens as saved from then on), a line with a part of its route that was not found (it is tried again once the streets have loaded, and saved only if more of the route is found), and an out-of-date line whose route uses streets that a street layout closes.

If someone else saved the same drawing while you were changing it, a banner names them and asks which one the project should keep: **Keep mine** saves yours over theirs, **Use theirs** drops your changes and opens theirs. Nothing is saved until you choose. The same goes for the [railway tool](railway-tool.md) and [street setups](gis-streets.md).

## Tools

| Tool            | Key | What it does                                                                                  |
| --------------- | --- | --------------------------------------------------------------------------------------------- |
| Select and move | V   | Click a point to select it; drag it to move it. Click the empty map to clear the selection.   |
| Add point       | P   | Click a street to add the next point. Click on the line to insert a point between two others. |
| Pan             | H   | Move the map without editing.                                                                 |
| Bus depot       | D   | Click the street at the depot gate. The line pulls out from and in to it (see below).         |

**Delete** removes the selected point. **Escape** clears the selection.

A point sits where you click, on the nearest street the vehicle may use. Each time you add, move or delete a point, the tool picks the travel direction at every point for the quickest whole circuit, so the route does not depend on the order you drew the points in and does not change when more streets load.

## Draw the line

- Points are routed in order, and the last point is always routed back to the first. The line is a closed circuit: what one vehicle drives in one full cycle. Arrows on the line show the direction of travel.
- New points are **via** points (small circles): they shape the path and carry no passengers. Select a point, in the list or on the map, to make it a **Stop** or an **End stop**, rename it, or delete it. Stops show as numbered squares with their name. A stop takes the street name until you rename it.
- A selected stop has **Features** to mark what it has (step-free access, ramp, lift, escalator, tactile paving, toilets, bike parking). The [Schematic](schematic.md) tab shows them as symbols.
- Each stop shows its bus bay to scale on the sidewalk where it is served.
- **Optimise** chooses the travel direction at every via point for the shortest whole circuit. **Clear line** removes all points.

## The panel

- **Stat tiles:** circuit length; stops and end stops; cycle time (running time + dwell at every stop + layover at every end stop); vehicles needed for the headway. Headway, dwell and layover are under _Service_.
- **Route points:** the circuit in order with the length of each leg. The arrow back to point 1 is the closing leg.
- **Checks:** problems first, then advice. Click a check to select the point it is about.
- **Directness** (under _Reliability_): for a line with two end stops, each direction's length over the straight distance between its end stops, such as `1.18× Hamra → Antelias`. Above 1.4 the checks warn that riders going end to end take a long way round; straighten the route or split it into two lines. Circular lines and lines whose end stops are less than 1 km apart are not checked.

## Rules the router follows

The rules are the project's, for every street line: **Project preferences → Parameters** sets the driving side (`street.driving_side`), the station grouping distance (`analysis.station_grouping_m`) when a detour from turning round is warned about (`street.detour_warn_m`, 500 m) and when a line is not direct enough (`street.directness_warn_ratio`, 1.4; `street.directness_min_m`, 1 km).

- Buses never make a U-turn on the street or reverse. They may turn round only at mapped turning circles, turning loops and mini roundabouts. Otherwise the route goes round the block.
- A stop sits on the sidewalk you click next to. In right-hand traffic it is served by vehicles that have it on their right (left in left-hand traffic). A two-way line puts its outbound stops on one sidewalk and its return stops on the other. Stops within the station distance form one station.
- One-way streets (with bus contra-flow lanes), turn bans, `maxheight`/`maxweight`/`maxlength`, barriers and access tags (`bus`, `psv`, `motor_vehicle`, `access`) are respected. City buses do not use motorways; intercity buses may. Guided busways are for BRT only, and BRT prefers bus lanes. Trolleybuses need overhead wire, or a battery range for the stretches without it.
- **Show roads this vehicle may use** draws them in grey. Bus lanes are teal, and overhead wire is green.

## Stop and station names

- A new stop (a point you make a stop or end stop) or a new station that is within **150 m** of an existing stop or station takes its name: they are one stop or station for passengers. The street line tool uses the project's station grouping distance (150 m by default); railway stations are measured to the platform, not the centre. This works across the tools, so a bus stop beside a railway station takes the station's name.
- With nothing that close, the name comes from the map around it (within 500 m): a station or stop already on the map, a landmark, the district, a facility, a street corner ("A / B"), a main street, a street, then a local place name. The note at the bottom of the map says what the name came from.
- A new railway station is named after the place it serves first: a railway station already on the map within 500 m, else the nearest district, village, town or city within 3 km, and only then a landmark, a facility or a street within 500 m. In open country a station therefore takes the name of its village, not of the road beside it.
- Names are unique otherwise. If the best name is already used farther away, the next suggestion is used, or the name gets its district or street, "Market (Old Town)", or a number, "Market 2".
- Renaming a stop or station renames the ones next to it too. A name already used farther away gets a number, and the note says so.
- The 150 m default is the station grouping distance of [06-gis §9.3](../architecture/06-gis.md#93-stations-and-stops).

## Problems

- **Orange leg:** turning round costs more than the detour limit (500 m by default) or 25 % of the direct distance, whichever is larger. Consider putting the end stop where the vehicle can turn: a bus station, turning loop, roundabout or a block it can drive round.
- **Red dashed leg:** no legal path. A one-way street, turn ban, vehicle limit, or a dead end without a turning circle blocks it.
- **Red point:** no usable road nearby, or a stop on the wrong side of a one-way street.

## Level crossings

Where the line crosses a railway on the level, buses wait while the barriers or tram signals close the street. The expected wait is added to the running time of every leg that crosses, so the cycle time, the vehicles needed and the journey planner include it. The panel's **Level crossings** section lists each crossing with its wait per pass, closures an hour and how long the street is closed.

- **Where the crossings come from:** the railway drawn in the railway tool (the last design you built in this session).
- **When trains pass:** without a timetable, the service assumed for the railway: the longest peak headway of its mode in both directions (`timetable.policy_headway_peak_min`, so 8 regional or 24 tram passages an hour), each closing the street for the warning time, the train over the crossing at line speed (the mode's platform length as train length) and the barriers rising (`level_crossing.reopen_s`, 10 s; 5 s for tram signals).
- **The wait:** a bus that arrives at a random moment waits Σ c² / (2 T) on average, for closures c in a period T: the chance of meeting a closure times half its length, the same uniform delay as at a traffic signal (HCM). Running times use the busiest hour of the timetable (or the assumed peak); the off-peak value is shown too.
- Crossings of one street within each other's stop lines (two railways side by side) are one place to wait.
- Railway lines own their level crossings and are not delayed by road traffic. Trams drawn in the railway tool cross other railways at diamonds, which the rail timetable handles as conflicts.

## Directions and depot

- Two **end stops** split the circuit into direction 0 and direction 1 (used for timetables and GTFS). One end stop, or none, makes a circular line.
- Choose **Bus depot** in the tool palette (or press D) and click the depot gate; a shared depot can be picked under **Depot runs** instead. The tool routes a pull-out from the depot to each terminal and a pull-in from each terminal back, with the same rules. Until you pick, the pull-out and pull-in shown are the shortest ones, to and from the end stop nearest the depot. Pick which pull-out and pull-in to show; the grey dashed lines are the runs without passengers. The block builder (Phase 7) picks the ones each vehicle needs.

## Traffic and bus lanes

On main roads, buses in the general traffic take longer at peak than in a bus lane, and the running time includes that delay. The **Reliability** line under the totals shows how much of the circuit runs in main-road traffic and in bus lanes. To give a street a bus lane, or to separate one, set it up in the GIS tab ([Streets in the GIS tab](gis-streets.md)). A saved line then shows that its route is out of date, with **Recalculate** (see [Saving](#saving)).
