# Railway tool

Design tram, light rail, metro, commuter, regional, intercity and high-speed railways: stations, tracks, switches and crossings, all to scale. The layout follows the railways tab of the line and track drawing mockup. The design is in [ADR-0030](../adr/0030-railway-design-tool.md) and [ADR-0033](../adr/0033-railway-editor-implementation.md).

## Start

1. Click **Railway** in the top bar. The tool palette appears on the map and the railway panel on the right.
2. Pick the **mode**. Gauge, track spacing, radii, gradients, speeds, platforms and electrification come from the mode. The panel lists the main values; the full set and their sources are in the [assumption library](../../assumptions/DEFAULTS.md). To use other values in a project, change them under **Project preferences → Design rules per mode**: the editor then checks the drawing against the project's values for that mode, and **Use the library value** brings the library's back. The same page lists only the rail modes the project uses. Its **Checks** list names the design rules the editor tests, each with the international guideline it comes from; set a rule to **Off** to hide its findings, or show all of them, notes included, always as errors, warnings or recommendations; a finding you accepted with a reason stays a recommendation. Each finding in the Checks tab names its rule and guideline. Below the list, **Your own rules** lets the project add rules of its own: a name, what to measure (the distance between consecutive stops, a line's length, a platform's length, or a street stop's length or kerb height), the mode or every mode, at least or at most a limit, and whether Checks shows a break as an error, a warning or a recommendation. Among them, **Platform width** warns when a mode's side or island platform width is below the library's smallest width for the mode (TSI PRM), for the platform kinds the railway's stations have; **Platforms on curves or slopes** warns when a street-level station stands on sloping ground, and when the track along a platform is sharper than `platform.min_radius_m` (300 m, 150 m for trams; station tracks are drawn straight, so this part applies once stations can be curved). Service lines offer the catalogue trains the project uses (**Project preferences → Vehicles**) and the project's own trains ([own vehicles and fleet](vehicles-and-fleet.md)).
3. Draw stations and tracks with the tools.

The drawing is saved with the project a moment after each change (see [Saving](street-line-tool.md#saving)). It opens again, with the map on it, for everyone who opens the project.

## Tools

| Tool            | Key | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------- | --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Select and move | V   | Click a station, track, switch or signal to inspect it. Drag a selected station to move it, or its round handle to rotate it. Drag a selected switch or signal along its track. Click a red or amber ring (an error or warning) to see what it is about; a click anywhere else closes it. The pointer becomes a pointing hand over anything a click picks.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Station         | S   | Click the map to place a station with the level and platforms set in the panel.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Track           | T   | Draw a track (see below).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Turnout         | B   | Click a track to place a turnout, then draw the branch from it. Until the branch has its first point, the turnout follows the pointer: it leaves to the side of the track the pointer is on and faces the way the pointer is along it. On double track it places a double junction. A turnout may sit on a curve (a curved turnout) where the track bends no tighter than the smallest main-track radius for a turnout in a curve (1,000 m, 150 m for trams); the checks then give a warning. On a tighter curve they give an error.                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Crossover       | X   | Click a straight part of a double track to place a crossover (or a scissors crossover). Between two separate tracks side by side, click one and then the other: a turnout goes on each, facing each other, with a short straight track between their branches, centred on the first click. The two must be parallel (within 1°) and far enough apart for the turnouts' branches to meet. Select it later to change its element, scissors, position and side. A scissors crossover whose middle diamond does not fit between the tracks with the chosen turnout (the tram default R 50 m at 3.00 m track centres) is built as two crossovers in a row, the second mirrored, so trains still cross both ways; it needs about twice the straight track of one crossover. Where that runs onto a curve or into the spread towards the platforms, it is built towards the other side of where you placed it, and failing that from a turnout whose diamond fits, as before. |
| Signal          | G   | Click a track, station track or switch leg to place a signal. **F** turns the selected signal round.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Split or join   | K   | Click a track to split it there, or where two tracks meet end to end to join them (see below).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Take over       | E   | Take existing railways of the project area over as tracks (see below).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Pan             | H   | Move the map without editing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

**Delete** removes the selected element or point. **Escape** cancels the track being drawn; with nothing being drawn it goes back to **Select and move**, keeping the selection, and in Select and move it clears the selection. Picking another tool while a track is being drawn keeps the track: it ends at its last point. While you drag something or draw a track, the map shows the new layout at once and the checks (findings, signals, level crossings, street running) are run again when you let go or finish. Picking a tool that places something puts the selected element down, so the panel shows the settings for the new one. The settings for new tracks, stations and switches are remembered per project in your browser.

## Several railway systems

One drawing can hold several railway systems, for example a tram line crossing a regional railway.

- The mode at the top of the panel is the mode for **new** stations and tracks. Changing it does not change what is already drawn.
- Select a station or track to see or change its **railway system**. Each system keeps its own gauge, track spacing, radii, switches, electrification and train length.
- A track drawn from a station or switch takes that system automatically.
- Joining a track to a station or switch of another system gives a warning. If the gauges differ, it is an error.
- Where two systems cross on the same level, they share one diamond crossing. The sleepers of both are under the rails of both. Only one train at a time may be on the crossing, from either line.
- A flat crossing with a high-speed line is an error. Different gauges, and overhead lines of different supply systems, give a warning, because they need special trackwork and an insulated wire crossing.

The commuter and regional rail examples show a tram line crossing the railway on one diamond.

## Stations

- A new station takes the name of a stop or station within 150 m of its platforms (they are one station), or else a name from the map around it that no other stop or station uses: the nearest district, village, town or city within 3 km before any street. Renaming a station renames the ones next to it. See [stop and station names](street-line-tool.md#stop-and-station-names).
- A station has side platforms (at most two) and island platforms. Each platform edge serves one track, so an island serves two tracks.
- Platform length comes from the mode. Change it, the name, the level and the platforms in the panel.
- Under **Features**, mark what the station has: step-free access, ramp, lift, escalator, tactile paving, toilets, bike parking. The [Schematic](schematic.md) tab shows them as symbols.
- **Notes** at the foot of the panel of a station, a track or a switch take your own words on it: why it is there, where a figure comes from. They are saved with the drawing when you leave the field and are not used in any calculation.
- The level is street, underground (−1, −2) or elevated (+1, +2). Underground stations show thick box walls; elevated stations show the deck edge.
- **Bearing** is the station's direction as a compass bearing, clockwise from north (0° north, 90° east). Drag the round handle, or press **]** to turn it 5° clockwise and **[** to turn it back (Shift: 15°). **Align to track** lays the station along the nearest track within 60 m that does not start or end at it, keeping it facing the same way.
- Each end of a station has connection points: one per station track and one for each pair of tracks. Tracks start and end there and leave the station in a straight line.

Deleting a station or a switch keeps the tracks that ran to it: each ends in a free end where it met the station or switch. The number of a deleted station, track or switch is not given to the next new one. Undo and redo keep the tool in hand and the map where it is. A drawing saved by an earlier version with tracks still pointing at a deleted station is repaired when it opens, so those tracks can be seen and selected again.

## Draw tracks

1. Choose **Track** (T) and set single or double track, level, electrification and use (running or storage) in the panel.
2. Click a connection point (shown while drawing), the free end of a drawn track, the side of a drawn track, or the map to start. From the free end of a track, the new track is at the level set in the panel, with a ramp from the end's level if it differs. On the side of a track at the same level, a turnout is placed there and the new track is its branch (see **Turnout** above).
3. Click to add points. The tool fits a curve at each point: transition curves and an arc with the largest radius that fits, so there are no sharp corners.
4. Finish on a connection point, the free end of a drawn track or the side of a drawn track at the same level (a turnout is placed there, leaving to the side the new track comes from and facing it), double-click, or press **Enter**. **+** and **−** move the next points up or down one level; **Backspace** removes the last point.

Zoomed out, the connection points of a station end lie on top of each other, and a click takes one of them: one no track joins yet, else the station tracks the track at the other end joins, else the middle ones. Where that happens, a label beside the pointer names the station tracks the next click joins, for example "Damir · tracks 1–2", so you see it before you click. Zoom in to choose another connection point. Switch the label off in **Project preferences → Visuals → Railway editor**. **Checks** also warns when a running track arrives at a station on station tracks that no track leaves at the other end, because trains from there cannot run through; a terminus is not flagged, and a bay or loop track you meant can be accepted with a reason under **Findings you can accept**, after which it counts as information.

The free ends of drawn tracks are snap points, like a station's connection points. A track started or finished at one becomes part of that track, so the two are one connected track, when both have the same settings: number of tracks, level, mode, power, use, track bed, how it is built and costed, and no bridges, tunnels or single-track stretches of their own. Otherwise the two stay tracks of their own that meet end to end, and trains run through: draw a section with other settings (an existing tunnel, an open cutting, a new tunnel) on from the end of the last one and set it in the panel. A track that switches or signals are placed on keeps its start and direction: a track drawn on from its start goes before it, and its switches and signals stay where they are on the ground (their distance along the track grows by the added length). Only two tracks that both carry switches or signals, and would have to be turned round to become one, are left to meet.

The Track tool stays on after a track is finished, ready for the next one. (After placing a station, the editor changes to Select and move.)

After drawing, select the track to change it:

- Drag a point to move it. Drag the line of a selected track to add a point there and move it; a click on the line adds none. Click a point to set its radius, its transition length or level, or to remove it. An empty radius takes the largest that fits; where a tram turns from one street into another at street level, that is the largest whose curve stays off the corner of the block; an empty transition length takes the one the mode's rules give for the radius and speed, and 0 gives an arc without transition curves.
- Drag the square handles to make the straight out of a station or switch longer or shorter.
- Drag a free end onto a connection point, or onto the free end of another track, to connect it.
- Where an end joins a station, **Start joins** and **End joins** in the panel change which station tracks it joins at that station end, for example from tracks 1–2 to tracks 2–3, without drawing the track again. Only station tracks no other track joins there are offered. Changing a track from single to double (or back) moves each station end to as many station tracks: the ones it joined and the free one beside them. A double track that still joins only one station track is joined to neither there, and the design check says so.
- The panel lists each curve with its radius, transition length, cant and speed, the ramps between levels, and the time from end to end.

Where a track changes level, the tool adds a ramp next to the deeper or higher end. Its length follows from the mode's maximum gradient and vertical curve radius. A track that changes level shows its tunnel, deck and ramp zones.

Double track spreads smoothly to the station's track spacing where it meets a station.

For the cost estimate in the Tables tab ([Cost tables](cost-tables.md)), a track with underground stretches has **Tunnel built by** (Auto, Cut and cover, Bored tunnel (TBM)) and a track with elevated stretches has **Raised on** (Auto, Elevated guideway, Viaduct, Bridge). Auto builds the first underground level by cut and cover and the second with a TBM, and raises tram, light rail and metro track on an elevated guideway and main-line track on a viaduct. To cost one part of a line differently, draw it as its own track. When a track runs through a structure that is already there, such as an old railway tunnel, tick **Re-uses an existing structure**: its tunnels, ramps, bridges and viaducts are then costed at the refurbishment rate (_Refurbishing an existing tunnel, bridge or viaduct_) instead of as new. When a track runs outside public roads, tick **Needs land bought**: the cost tables then add the land along it and under the stations it reaches above ground ([Cost tables](cost-tables.md#land-and-property-purchase)). A station has **In an existing structure** for an old station box or hall, costed at _Refurbishing an existing station structure_.

**Construction** says whether a track is built **New** or is an existing railway that the project keeps, renews, upgrades or leaves abandoned:

- **Keep**: the railway stays as it is. It has no construction cost, and its switches cost nothing either. The cost tables say how many kilometres are kept.
- **Renew**: new rails, sleepers and ballast on the existing formation, like for like (_Renewing an existing railway's track_, counted with track, power and signalling). The power and signalling stay, and the tunnels, bridges and viaducts are costed as refurbished.
- **Upgrade**: the formation at grade is strengthened and its curves eased (_Upgrading an existing railway's formation and curves_), with new track, power and signalling. The tunnels, bridges and viaducts are costed as refurbished.
- **Abandoned**: the railway is out of use. It is drawn as a thin grey dashed line, and nothing else uses it: no trains run on it, it is not checked, and it has no cost. The switches and signals on it are left out with it, and a track in use that starts or ends at one of those switches ends there.

An existing track lies on the existing line on purpose, so it is never flagged as drawn on top of it, and **Re-uses an existing structure** and **Replaces an existing railway** are not offered for it. The appraisal takes these costs from the cost tables, so a kept track adds no construction cost or renewals there.

### Import track geometry

A network drawn in a GIS tool does not have to be clicked in again. In **Project preferences → Import**, under **Railway**, set single or double track, level, electrification and use, and click **Import track geometry…**. These are the same settings for new tracks as the railway tool's **Track** (T) panel. Pick a GeoJSON (`.geojson`, `.json`), KML (`.kml`) or KMZ (`.kmz`) file with coordinates in degrees (WGS 84).

- Every line of the file becomes one track with free ends and the settings you chose. GeoJSON LineString and MultiLineString and KML LineString (also in a MultiGeometry) and `gx:Track` are read. A track takes the name of its feature or placemark.
- Points and polygons are passed over: stations and switches are not created. Place stations on the imported tracks and join track ends yourself.
- The line's vertices become the track's corner points. Vertices that change the course by less than 5 m are left out, and the note after the import says how many were kept.
- The tool fits a curve at each corner point. A curve that the file draws with many short segments comes out as many short curves, which can be tighter than the drawn line and show up in the checks as radii below the minimum. Remove corner points there or set a radius.
- If nothing is drawn yet, the drawing moves to where the file is. Open the railway tool to see and work on the imported tracks.
- Limits: 50 MB, 2,000 lines, 20,000 corner points after thinning. Heights in the file are not used; the track takes its level from the setting and its heights from the terrain.

### Import LandXML alignments

A railway designed in a civil design tool can be brought in with its curves and heights. In **Project preferences → Import**, under **Railway**, set the settings for new tracks and click **Import LandXML…**. Pick a LandXML 1.2 file (`.xml`).

- Each alignment of the file becomes one track with free ends. Its straights, arcs and clothoids become corner points: the point where the straights on either side meet, with the arc's radius and the clothoids' length as the point's radius and transition length.
- Where the alignment has a vertical profile (PVIs with parabolic or circular vertical curves), the track keeps it as fixed design heights: the rail top follows the file, not the ground, and the checks warn where it is steeper than the mode allows. If you later change the track's length, the profile is stretched along it.
- Single or double track comes from the file where it was exported by MobSimLab, otherwise from the settings. Level, electrification and use come from the settings. Station track alignments of MobSimLab's own export are left out, since stations are not created.
- The file must name its coordinate system with an EPSG code (`CoordinateSystem` with `epsgCode`, an `EPSG:` name or a WKT with an EPSG authority). Grid lengths are turned into true metres with the grid's scale factor. Supported:
  - UTM on WGS 84 (EPSG:32601–32660 north, 32701–32760 south) and ETRS89 (25828–25838), with Germany's 6-digit zone variants (4647, 5650), and Australia's MGA zones (GDA94 28348–28358, GDA2020 7846–7859), and Italy's RDN2008 UTM zones (6707–6709)
  - Germany Gauss-Krüger zones 2–5 (31466–31469), Austria (31254–31256), Italy Monte Mario (3003, 3004)
  - Finland (3067), Sweden (3006), Poland (2180), Greece (2100), Great Britain (27700), France Lambert-93 (2154), Belgium (3812, 31370), Netherlands (28992), and Switzerland (2056, 21781)
- If nothing is drawn yet, the drawing moves to where the file is. Limits: 50 MB and 2,000 alignments.

### Export alignments for civil and BIM tools

In **Project preferences → Export**, the part **Exchange with civil and BIM tools** has two buttons. It shows once the railway has a track or a station. The buttons download the railway for tools such as 12d, OpenRoads Designer, Carlson Civil and BIM viewers.

- **Export LandXML** writes a LandXML 1.2 file (`<project>-alignments.xml`). Each track is one alignment along its centre line (the middle between the two tracks of a double track), and each station track is a straight alignment of its own. The horizontal geometry is the straights, clothoids and circular arcs the tool fitted. Where the ground heights loaded, each alignment has a vertical profile of the rail top: PVIs with parabolic vertical curves. A `Feature` keeps what LandXML has no place for: single or double track, the track centre distance, and whether it is a station track.
- **Export IFC 4.3** writes an IFC 4.3 file (`IFC4X3_ADD2`, `<project>-alignments.ifc`). It has the same alignments as `IfcAlignment`, with a horizontal layout and, where there are heights, a vertical layout. The railway is an `IfcRailway`. Each track is a railway part of type TRACK, positioned by its alignment. Each station is a railway part that holds its station tracks and its platforms (boxes of the platform's length, width and height).
- Both files are in the UTM zone of the drawing's origin on WGS 84, for example EPSG:32633. LandXML gives grid coordinates, and its lengths and radii are grid lengths: the true length times the zone's scale factor there, about 0.9996 to 1.0004. The IFC file keeps the drawing's true metres and georeferences them with a map conversion to the UTM zone. That conversion is exact at the origin and within a few centimetres for 5 km around it.
- Before the file is made, the ground heights the drawing needs are loaded. If they do not load, the file is still made without vertical profiles and a note says why.
- Heights are metres above sea level (the geoid) from the terrain source.

## Heights and gradients

Once a drawing has tracks or stations, the tool loads the ground heights under them. They come from Copernicus GLO-30, the same source the cable car tool uses. Every track then gets a vertical profile:

- The ground along the track is smoothed over 100 m. GLO-30 is a surface model, so this removes buildings and trees the track passes.
- The rail top is the ground plus the height of the track's level: street level, elevated +1 or +2, underground −1 or −2, or an open cutting (Cut) half as deep as −1. Along a ramp it changes from one level to the other. The gradient follows from the rail top.
- An **open cutting** is a trench below the street without a roof, such as the stretches between tunnels on an old railway alignment. It is drawn open on the map, streets and street-level tracks cross it on bridges (no level crossings), and the cost estimate prices it as an open cutting rather than a tunnel.
- **Stations are always level.** Their rails sit at the average ground height under the station, plus the station's level. A track that starts or ends at a station, or at a switch on another track, meets that height exactly. It takes up the difference over a length that uses half the mode's maximum gradient.
- **A railway off the street keeps within its maximum gradient.** Metro, commuter, regional, long-distance and high-speed track is built with cuttings and embankments, so its rail top does not follow every rise of the ground: it stays as near the ground as the mode's maximum gradient allows. The checks then note, once per track, how deep its cuttings and how high its embankments are and over what length. A deep cutting may in fact be a tunnel and a high embankment a bridge; change the track's level there if so. A tram or light rail track runs in the street and follows the ground.

Select a track to see its profile: the rail top and the ground, the height range, and the steepest gradient against the mode's maximum. Select a station to see its rail height and the ground along it. The track topology for operations carries the gradients, so running times include them.

The checks report:

- **Too steep:** track steeper than the mode's maximum gradient (warning). For a tram or light rail track this is either because of the ground, or because a level station or switch has to be met close by. For other railways it is reported only where the two ends of a track are fixed at heights further apart than the gradient allows over its length.
- **Off the ground:** street-level tram or light rail track more than 1 m above or below the ground where it meets a level station or switch (warning). The street has to be regraded there.
- **Cuttings and embankments:** for other railways, a note per track with the deepest cutting and the highest embankment that keeping within the maximum gradient needs, and their length (information).
- **Station on a slope:** a street-level station where the ground falls more than 2 m along it (warning). Every station also gets a note with its height.

Heights are accurate to about ±4 m. Without heights, because they have not loaded or the area is outside coverage, tracks keep the flat-ground ramps.

## Switches and crossings

- Switches come from the catalogue for the mode (for example tram 1:5 R50, mainline 1:9 R190, 1:12 R500, high-speed 1:26.5 R2500). **Project preferences → Switches** sets which of them the editor offers for each mode, and the default turnout new switches start with. Change the element, the side, the direction or the mirror image in the panel.
- Crossovers, scissors and slips go on straight track only. A turnout may sit on a gentle curve (a warning) but not on a tight one (an error), and no switch goes on a ramp.
- Tracks that cross on the same level share one piece of trackwork with a diamond crossing. On high-speed lines, or at angles flatter than 1:9, this is an error: put one track on another level instead.
- **Slips**: where two single tracks cross at the angle of a catalogue slip (1:9 on main lines), the panel's **Diamond crossings** list lets you make the diamond a single slip or a double slip. Trains can then also turn from one track to the other, at the slip's turning speed (40 km/h for the 1:9 slips); straight through, the slip limits the speed to its through speed. A single slip has one turning route; **Turn the slip to the other side** swaps it. The slip needs straight track over its whole length on both tracks; if the tracks cross at another angle, the checks give the angle to aim for. There is no slip in the catalogue for trams yet.

## On the map

- Zoomed in (from zoom 17.5), every rail is drawn at the real gauge on its sleepers. Overhead line masts and wire, or the third rail, show on electrified tracks. The third rail has gaps at switches and crossings.
- Further out, each track is one line, and below zoom 12.5 each alignment is one line.
- Tracks on the same level merge into one piece of trackwork. Lower levels are drawn under higher ones and paler.
- When a station or track lies outside the project area, a notice at the bottom of the map says so while you draw, with a link to **Project area** in Project preferences. Map data, heights and the analyses cover the area only, so widen the area or draw inside it.

## Level crossings with streets and paths

When the map is zoomed in to zoom 13 or closer, the tool loads the streets on screen. These are the same OpenStreetMap streets the street line tool uses. Wherever street-level track crosses a street used by road vehicles, or a footpath or cycle path, it makes a **level crossing**. The panel lists them under **Level crossings**; click one to go to it.

- Railway track gets barriers, and tram track embedded in the street gets traffic signals. When zoomed in, the street surface covers the sleepers, the rails stay on top, and the stop lines and barriers are drawn on the street.
- Buses, trolleybuses, depot runs and cars wait at the stop lines. They never stop on the track.
- Footpaths, cycle paths, shared paths and bridleways (OpenStreetMap `footway`, `cycleway`, `path`, `bridleway`) crossing railway track get lights with pedestrian gates or a maze. Over tram or light rail track they get a marked crossing with warning signs. The list shows who uses the path (walking, cycling or both, from the path's `foot` and `bicycle` tags). A path without a width in OpenStreetMap is taken as 2.5 m wide.
- A street on a bridge or in a tunnel, or a track below or above street level, is not a level crossing. A tram running along a street is not crossing it.
- Warnings for crossings outside the usual rules: a metro or high-speed line crossing a street, a third rail, a line speed above 160 km/h, or a motorway. They can be built, but only with special safety measures, which the warning names: full barriers, obstacle detection, train protection that stops trains while the crossing is not clear, or a gap in the third rail. The panel marks these crossings. Usually a bridge or underpass is the better answer.
- Other warnings:
  - The street crosses at an angle flatter than 45°.
  - A path that cyclists use crosses at an angle flatter than 60°: a bicycle wheel can drop into the gap beside the rail.
  - A trolleybus wire crosses the railway's overhead line. A tram line needs an insulated wire crossing. On a 15 or 25 kV main line, trolleybuses cross on battery.

Where streets did not load (for example, while signed out), the panel says so and those crossings are not checked.

## Trams in the street

Tram and light rail track at street level is embedded in the street (unless you set the track bed to ballast). Where it runs along a street loaded from OpenStreetMap, the panel lists it under **Street running**:

- **Own lane**: the street is wide enough for the tram's lane and a road lane each way beside it. When zoomed in, solid lines mark the tram lane.
- **In traffic**: it is not, so cars and buses drive on the track and the tram runs with them. Dashed lines mark where the tram runs. On a main road this is a warning, because the tram is held up and runs late. Give it its own lane, or use traffic signals that let the tram go first.
- **Pedestrian zone**: the tram runs at walking pace.

To decide instead of the width, set the street up in the GIS tab ([Streets in the GIS tab](gis-streets.md)): **Own lane** resolves the in-traffic warning, and a kerb or separate track bed (separation) keeps cars out of the lane. Where a tram runs in traffic without a bike lane, a check warns that cyclists ride along the rails.

On the street the tram keeps to the street's speed limit (from OpenStreetMap, otherwise 50 km/h). Running times, signals and the track topology use the lower speed. Tram stops on the street get a note on how passengers board: from the pavement, or from an island platform in the middle of the street that needs a pedestrian crossing. Where the tram crosses another street at a junction, that is a level crossing with traffic signals (see above).

## Existing railways

Existing railways are off by default. To use them, open **Account and settings → App settings** and turn on **Show existing railways from OpenStreetMap**. The setting is saved to your account. The editor then loads the railways already built around your design from OpenStreetMap and draws them in purple under it: solid where in use, dashed where under construction, faint where disused, preserved, in a tunnel or on a bridge, and faint and dotted where abandoned (the track is gone and the formation is left). Abandoned lines are in map data imported from this version on; import the map data again to see them in an older project. Track points snap to disused and abandoned lines too, so a reopened line can follow the old formation; only a line in use or under construction counts as a join.

In a project with imported map data, the railways inside the project area come from the import. Outside the area's polygons (between two city polygons, or across a border) they are read live from OpenStreetMap as you look there and kept with the project, so a line can be followed past the edge of the area. That needs the OpenStreetMap server to be reachable.

- **Join an existing line**: start or end a track on an existing railway. Clicks within a few pixels of it snap onto it. The end then joins the line instead of being an open track end, and the panel lists it under **Existing railways**. A purple dot marks the join.
- **Checks at a join**: a different gauge is an error, since trains cannot run from one to the other. A different railway system (for example a tram track joining a main line) or a different power supply (overhead line or conductor rail, and the voltage) is a warning: through running needs vehicles built for both. Where the new track meets the line at a sharp angle, rather than running alongside it, there is a warning too. The panel says whether the track continues the existing line at its end or needs a new turnout in it.
- **Crossing an existing line** on the same level is a warning: it needs a diamond crossing in someone else's track and a shared interlocking. Take the new track over or under it. A tram crossing a tram line is fine: the panel just notes the diamond.
- **Drawing on top of an existing line** is a warning: join the existing track instead. If your track is built new on the alignment of the existing line it replaces, tick **Replaces an existing railway** on the track; if it is the existing line, kept, renewed or upgraded, set its **Construction**. Either way, lying on top of the old line is no longer flagged.

Railways load for the area on screen from zoom 13. Zoomed out further, for example to a whole national network, the editor draws an overview of the railways in use from the project's imported map data, so you can check the drawing against the real lines anywhere; zoom in to snap to them and to see disused and abandoned lines. Without imported map data the overview stays empty.

Existing railways cannot be edited as they are, and their stations and signals are not loaded. Where they did not load (for example, while signed out), the panel says so. To edit them, take them over (below).

### Take over existing railways

The **Take over existing railway** tool (key **E**) makes the existing railways of the project area into tracks of your design. It needs the project's imported map data, and offers only the railways in it.

1. Pick the tool. The railways of the project area are drawn in teal on the map and listed in the panel, each as one line from junction to junction. Where a railway carries on straight with another status, for example from in use to abandoned, it stays one line, unless a buffer stop is there. Two tracks side by side become one double track. A line that starts inside the area is kept whole.
2. Choose which **Status** (in use, under construction, disused, abandoned, heritage) and **Kind** (railway, narrow gauge, light rail, tram, metro) to take over. Click a line on the map, or its box in the list, to leave it out or take it in again.
3. Check the summary: how many lines and kilometres, how many double tracks, how much of the length OpenStreetMap gives a speed, gauge and power for (the rest comes from the mode), and how far at most the fitted curves lie from the OpenStreetMap line.
4. Choose the **Mode**: each line's own, proposed from OpenStreetMap (tram, light rail and metro by kind; a railway with 250 km/h or more is high-speed, a main line is intercity, the rest regional), or one mode for all.
5. Press **Take over**. The lines become tracks with corner points and curve radii fitted to OpenStreetMap, single or double, with the power OpenStreetMap gives. Sidings and yards become storage tracks. The tracks are selected, so you can change them together.

A taken-over track is like a drawn one: move its points, change its radii, mode, level, power or number of tracks, split it, join it, or delete it. The OpenStreetMap railway under it is no longer drawn, and it is not flagged as lying on top of it. Each track remembers the OpenStreetMap ways and nodes it came from and the day. It counts as existing track kept as it is, so it adds no construction cost; change that under the track's cost settings if you renew or upgrade it.

Bridges, tunnels and cuttings in OpenStreetMap give the track its levels: a bridge is elevated, a tunnel underground, with a ramp next to each, ending where the bridge or tunnel begins. A point on the straight marks each end of a ramp; where a ramp ends on a curve, the curve's corner takes the level. Bridges, tunnels and cuttings shorter than 50 m, such as a culvert or a road over the line, stay at street level.

**Stations and switches** come along when **Also take over stations and switches** is ticked (it is by default). Lines then run on through junctions: of the ways that meet there, the two of the same kind that turn least carry on, and the others become branches. The panel counts the stations and switches the chosen lines bring.

- **Switches.** A branch leaves its line by a turnout at the OpenStreetMap junction, facing the way the branch goes; a double track leaving a double track by a double junction. A short line between the two tracks of a double track becomes a crossover. A switch tagged in OpenStreetMap with no line leaving it becomes a turnout towards the way that leaves there. Each takes the mode's default turnout from the catalogue (or the project's choice). Two branches from one point (an OpenStreetMap three-way switch, which the catalogue has no part for) become two turnouts one after the other, listed as information for you to check. Slips tagged in OpenStreetMap go into the diamond crossings found there.
- **Stations.** A station or halt in OpenStreetMap within 100 m of a running line becomes a station on it, with its name. Its platforms come from the OpenStreetMap platforms beside the line: their length, and whether each is a side or an island platform, as long as they serve the tracks there; otherwise the station gets one platform per track and the mode's platform length. A line that leaves by a switch before the station and comes back after it, running beside it (a passing loop), becomes a station track. The line is cut at the station's ends. A station never reaches past a switch or the end of its line: its platforms are shortened to fit, and when they would be shorter than 30 m it is left out and named in the panel. Taken-over stations count as existing structures.

A branch that curves sharply right after its switch can fail the radius check: the catalogue turnout already turns it, so move its first corner point or choose another turnout.

#### When the map data is refreshed

Refreshing the project's OpenStreetMap import never changes taken-over tracks. Instead, the railway panel lists **OpenStreetMap changed under taken-over tracks** for each track where the new import differs from what it was taken over from:

- OpenStreetMap ways of the track that were deleted, reshaped (nodes added, removed or moved) or retagged (status, speed, gauge, power, name, bridge or tunnel);
- new ways along the track, where a mapper split one of its ways;
- new ways joining the track, such as a new branch, siding or connection (ways you have taken over since are not counted);
- the status, speed limit and gauge OpenStreetMap gives now, where they differ.

Click a track's name to select it and change it as you see fit. **Checked** keeps the track as it is and compares it with the new import from then on; **Mark all as checked** does that for every taken-over track. Agents see the same list with `list_existing_railways`.

### Split, join and make two single tracks

The **Split or join track** tool (key **K**) splits the track you click, selected or not, on a straight and level stretch at least 5 m from curves, switches, single-track stretches and the track's ends. A click on a curve, a ramp or near a switch splits at the nearest place within 300 m where it can, and the message says how far from the click; where there is none, the reason shows next to the click. Bridges, viaducts and tunnels set on the track are cut at the split. The two parts stay connected, so trains still run through. Switches, signals, accepted findings, yards and the vertical profile move with the part they lie on. Click where two tracks meet end to end to join them again; both need the same number of tracks and the same mode. Tracks of different modes that meet end to end get the same warning as a track joining a station or switch of another railway system.

A double track's inspector has **Make two single tracks**: each line of the double track becomes a single track of its own, with its own curves, so they can be moved apart.

## Signals

Signals are generated from the design and drawn on the map. They follow the design: when you add a switch, move a station or lengthen a track, the signals change with it. The generator puts them here:

- In front of every switch, and at the point on each leg where a train is clear of the other track, there is a main signal. Same-level crossings get one on each side. On storage track these are shunting signals.
- At the ends of platform tracks that lead on, there are starter signals.
- On plain line, block signals in both directions split the line into blocks no longer than a train needs to stop from line speed, plus the sighting distance and the overlap. Metro (CBTC) and high-speed lines (ETCS Level 2) are signalled in the cab, so these are block markers (blue) instead of signals with lights.
- Trams drive on sight. They get signals only at switches and crossings with other railways.
- On lines with lineside signals (fixed block), a main signal that no other signal announces gets a **distant signal** in front of it, at the distance a train needs to stop from line speed plus the sighting distance.
- On those lines, where the line speed drops along a track (for example before a tight curve), a **speed signal** shows the new speed, and a **speed warning** announces it at the distance a train needs to slow down to it. Under cab signalling the cab shows both, so there are none.

Each signal is drawn on the right of the track, with an arm pointing the way it governs: red for main and block signals, white for shunting, yellow for distant signals, teal for speed signals and speed warnings. The panel shows a speed signal's speed, and you can change it. Click a signal to change its kind or name, turn it round, or delete it. Drag it along the track to move it. Signals you place with the Signal tool come on top of the generated ones. A generated signal you change or delete stays as you left it while the rest of the plan keeps following the design. **Reset to generated signals** in the panel drops your changes.

Every change is checked, and the result is shown in the issue list and on the signal:

- **Missing signal** (warning): you deleted a generated signal in front of a switch, a crossing or at a platform end, so trains are no longer stopped before it. A deleted block signal makes the block longer than needed, so fewer trains fit per hour. A deleted distant signal means trains must approach the main signal ready to stop, and a deleted speed signal leaves a drop in speed unsigned.
- **Signal in the wrong place**: inside a switch, crossing or level crossing area it is an error, because a train stopped there blocks it. Where a train stopped at it reaches back into such an area, or the next signal is closer than the train's braking distance, it is a warning. A main signal in front of a switch turned into a block or distant signal is a warning too.
- **Helpful signal** (note): an extra signal on plain line splits the block, so trains can follow each other closer. For trams, which drive on sight, the note says an extra signal does not help.

If you delete or redraw a track, signals of yours on it get a warning.

## Service lines

A service line is a route trains run on the drawn track: its stops in order, its train and its headways. Publish the lines to ride the trains in the journey planner.

1. Pick **Create service line** at the bottom of the tool palette (key **L**). A new line opens under **Service lines** in the panel. This tool is the only way to start a new line.
2. Click the stations in the order trains call at them. Each station must be reachable on track from the one before, in either direction of running; if it is not, the station is not added and the message says which stations no track joins. Press **Enter** or **Esc** to finish. A line left without stops is removed again.
3. In the panel, change the stops if needed: the arrows change the order and **×** takes a stop off. **Add stops on the map** picks more stations after the last one, with the same check. The return trip runs the stops in reverse.
4. **Train**: a rail vehicle from the vehicle catalogue, and how many units run coupled. The train's length follows from the two (catalogue length × units); the panel shows it with the top speed and places. Each platform is checked against the longest train of the lines that stop there.

   **Platform access** under the train lists every stop with how passengers board, checked against the TSI PRM limits in **Project preferences → Design rules per mode → Platform accessibility**:
   - **Level access**: the floor is within 50 mm of the platform height and the gap to the platform edge is at most 75 mm.
   - **Step access**: the floor is at most 230 mm above or 160 mm below the platform, and the gap is at most 200 mm.
   - **Boarding aid needed**: beyond those limits, so a ramp, lift or gap filler is needed.
   - **Train wider than the platform edge allows**: the platform edge is closer to the track centre than half the train's width.

   The height difference is the train's floor height minus the platform height of the station's mode. The gap is the platform edge's distance from the track centre minus half the train's width (station tracks are straight). A train whose catalogue entry has no floor height is checked at the mode's default floor height, and the panel says so. Each stop also says when its platform is shorter than this line's train plus the stopping tolerance.

5. **First** and **last departure**, and the headway **in the peaks** (07:00–09:00 and 16:00–19:00) and **off-peak**. A new line starts with the mode's usual headways from 05:00 to 24:00. The service starts and ends gradually, as railways run it: the first half hour runs at twice the off-peak headway and the next half hour at one and a half times it; in the hour before each peak the headway steps twice from off-peak towards the peak headway, so the peak headway runs from the start of the peak, and it steps back in the hour after; the last hour of the day mirrors the first. Ramps share an off-peak stretch shorter than two hours, and headways are rounded to whole minutes. Each step runs from its start; a train that would leave less than half a headway before the next step's first train is left out, so two trains never follow each other a minute or two apart.
   **Dwell at stops**, **shortest turnaround at the ends** and **recovery margin** (a share added to the running time) are the project's values (Project preferences → All parameters: "Dwell time at a stop", "Layover at each terminal" and "Recovery time in the planned timetable", the assumption library's where the project leaves them) until the line sets its own. The timetable uses the values the panel shows. A stop with a longer or shorter dwell than the rest, such as a border control or a hub, takes its own: type the seconds in the small field next to it in the list of stops; empty takes the line's dwell again. The dwell applies in both directions.
   **Trains that reverse on the way.** Where a line goes back the way it came at a station between its terminals, such as a junction station where a branch leaves towards the line's start, press **⇄** next to that stop. The train stops there, the driver changes ends, and the same train goes on; passengers stay on board, and the journey planner shows one trip from end to end. **Time to reverse** (shown once a stop is marked) is how long the train stands there; it is the shortest turnaround at the ends until you set it. If the part before a reversal cannot run, the rest of that trip does not run either, and the line's report says so. A train that comes from or goes to stabling does not reverse on the way, so give each end of such a line a storage track it reaches directly.

6. Click **Publish timetable**. The timetable planner finds each train's path through the track, its running time from the train's power and speed, and conflict-free departures; trains turn back in the terminal platforms and stable on storage tracks or in the terminals. A storage track set to **Layover between trips** (Track panel, **Trains stand here for**) is an end-station siding: before a train is needed, the planner brings it there early from an overnight track, while the line has room, and it waits there for its first trip; at the end of the day it goes back to an overnight track as soon as the line has room. No train stays overnight on such a siding. A trip with no train takes one from a storage track within 30 km of its first stop; failing that, one that stood overnight in the trip's own first platform, where that platform is the line's terminal and no other line stops there; only then one brought empty from farther away, which the line's report names with the distance, so you can add stabling near the line's ends. Where the siding or the depot is entered from a platform, the train reverses in the line's end platform on the way. Each line then shows its trips, trains and end-to-end time, and what could not run and why. The timetable is saved with the project, together with the stretches of track each line's trains take on any day type, and the trains are ready in **Simulator → Journey time A → B**. The **Service lines** layer shown on every map tab and the GIS export draw each published line along that exact route: the side of a double track, the crossovers and the platforms its trains use. Once the tracks, switches or stations change, a line is drawn along the shortest way through its stops until the timetable is published again.

When the drawing or a line changes, the panel says so; publish again to update the journey planner. The catalogue gives a train's length, top speed, power and capacity; acceleration, braking and running resistance come from the mode's assumptions. A layout without crossovers next to the terminals limits how often trains can run; the line's report says so.

**Lines of different modes on one track.** Regional, long-distance and high-speed lines can share tracks and stations, as on German main lines, or run on tracks of their own, as French high-speed lines do. A line stops only at its own stations and runs through the others. Where lines share track, the faster mode goes first: high-speed, then long-distance, then regional, then commuter trains. A train of a faster line keeps its time, and a slower train in its way waits in a station for it to pass, on a loop or the other track of an island platform, or leaves its first station a little later. A train waits at most 10 minutes for this; on long main lines with stations far apart, raise "Longest a train waits at a station for a faster train to pass" in Project preferences → All parameters (about 30 minutes on a 345 km line), and "Longest a vehicle waits at a terminal for its next trip" there too when trains run every hour or two (Tables → Timetables shows the value in use). Draw stations with more tracks than the line (side platforms next to an island) to give trains a place to wait. Tram, light rail and metro lines do not overtake.

### Time-distance graph

After publishing, open a line and click **Time-distance graph** under its report. The graph shows the line's stations down the side, at their distance along the track from the first terminal, and the time of day across. Each train is one line: solid towards the last terminal, dashed on the way back. A steeper line is a faster train and a flat part is a stop. Choose the **morning peak** (06:30–09:30), **midday** (11:00–13:00), **evening peak** (15:30–19:30) or the **whole day**.

The graph also shows conflicts with other trains:

- Trains of other lines that run between two or more of the line's stations are drawn thin and grey.
- A departure the planner moved from its clock-face time to keep clear of another train is drawn in amber.
- Under **Conflicts**, each moved departure is listed with how far it moved, and each trip that could not run is listed with the reason and the train in its way.

## Checks

The panel lists errors and warnings as you draw. Click one to go to it. Among them:

- radius below the mode's minimum (error) or the recommended value (warning)
- switches that do not fit, overlap, or sit on a curve, ramp or spread zone
- diamond crossings, and crossings between tracks on different levels without a ramp
- tracks closer than the clearance marker distance
- a track running through a station on the same level
- platforms shorter than the train plus the stopping tolerance (5 m unless changed in Project preferences; the longest train of the lines that stop there, else the mode's usual train)
- a double-track terminus with no crossover
- storage tracks shorter than one train
- open track ends and lost connections
- gradients steeper than the mode's maximum, street-level track off the ground, and street-level stations on a slope (with terrain heights)

### Accept a finding with a reason

Two kinds of finding can be accepted one by one, because on a line that already exists they cannot be designed away: a **curve below the minimum or recommended radius**, and a **stretch steeper than the maximum gradient** (the terrain heights are a 30 m surface model, so beside a cutting, an embankment or a bridge they are not the heights of the line). Select the track; under **Findings you can accept** press **Accept with a reason**, type why, and confirm.

- An accepted finding stays in the list as information with your reason. It no longer counts as an error or warning and no longer blocks publishing.
- An accepted curve is a speed restriction: trains take it at the speed its radius allows, and the run times use that speed.
- **Withdraw** makes it count again. An acceptance belongs to its place on the track: move the curve's point and the finding counts again.
