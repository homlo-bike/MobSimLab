# Streets in the GIS tab

The GIS tab also measures the [walk coverage and stop spacing](gis-walk.md). The [population](gis-population.md) import, at the bottom of **Regions**, brings in WorldPop or GHSL for the project area, or your own population files.

Say how a street is shared, where OpenStreetMap is missing or wrong, or to test a change such as a new bus lane, a street closed to cars or a tram with its own lanes. Your layout overrides OpenStreetMap in the [street line tool](street-line-tool.md), the [railway tool](railway-tool.md) and the [road simulation](road-simulation.md), for running times and for the reliability and safety checks.

## Set up a street

1. Open the project's **GIS** tab and zoom in to street level (zoom 13 or closer). The streets on screen load by themselves, as in the street line tool.
2. Tap a street. Its panel shows a cross-section of the street and two choices:
   - **OSM default** keeps the lanes OpenStreetMap gives the street.
   - **Custom layout** lets you lay the street out yourself, section by section from building to building. **Customise this street** starts from the street's lanes as OpenStreetMap describes them (from zoom 16; zoomed out, from a typical street with its lane count).
3. In a custom layout, the strip at the top shows the sections left to right, looking along the street as OpenStreetMap draws it, to scale. Tap a section to change it:
   - **What is it?** A **Lane or path**, **Parking**, a **Traffic island**, a **Green strip** (trees, grass or shrubs) or **Protection** (a kerb, bollards or planters).
   - **Who can use it?** For a lane or path, pick one or more of **Cars**, **Buses**, **Trams**, **Bikes**, **Taxis** and **Pedestrians**. One is a lane of its own (a bus lane, a tram lane, a sidewalk); more than one is mixed traffic, such as a tram lane buses may use, or general traffic of cars, buses and bikes. Lanes trams use have rails.
   - **Direction**: **↑ With** runs the way the street is drawn, **↓ Against** the other way, **↕ Both** either way.
   - **Width** in metres. Under the strip, the total width is compared with the street's width where OpenStreetMap tags it.
   - **←** and **→** move the section, so a bus lane can go in the middle. **Duplicate** copies it, **Remove** takes it out.

   **+ Add section** adds an empty section after the selected one. **Start from a template** replaces the layout with a ready-made one: centre bus lanes behind kerbs, trams and people only, protected bike lanes, or trams with buses and cars beside them. **OSM default** goes back to OpenStreetMap's lanes.

4. **Reliability and safety** says what the layout means for cars, buses, trams and cyclists. **Reset to OpenStreetMap** removes the setup.
5. Setups are saved with the project, for everyone who opens it (see [Saving](street-line-tool.md#saving)). Setups an earlier release kept only in your browser move into the project the first time you open it.

From zoom 16 the map draws each street lane by lane, with its junctions, as OpenStreetMap describes it or as you laid it out, in your order and widths. The cross-section then shows the street's own lanes at their widths (parking lanes, kerbs and tram tracks too); zoomed out, it shows a typical street for the setup. Traffic keeps to the project's driving side (**Project preferences → Parameters**, `street.driving_side`).

## Signal priority at a junction

Tap a junction with traffic lights (from zoom 16). Under **Signal priority for street lines**, **As the lines set it** gives the street lines that have signal priority turned on their priority at these lights. **Own setting** picks for this junction what the lights may do (**Hold the green**, **Green sooner**, **Extra green phase**) and the **call distance before the stop line**; leave it empty for the library value (`road.tsp_detect_m`, 100 m). **Off here** gives no priority at this junction. See [Signal priority](road-simulation.md#signal-priority).

## Green waves along a street

A corridor gives the traffic lights along a street one common cycle and offsets, so that vehicles meet green from light to light.

1. From zoom 16, tap the first junction with traffic lights, then hold Shift (Ctrl or ⌘ also work) and tap the next ones along the street, in order.
2. **Make a corridor from these junctions** opens the new corridor. All the junctions need traffic lights. The corridors are listed under **Corridors**; tap one to open it, and the map marks its junctions.
3. Change the **Name**, the order of the junctions (↑ ↓) or remove one (✕).
4. **Green wave for:** **Cars** at the wave speed (`road.green_wave_speed_kmh`, 45 km/h, or your own); or **A street line**: the wave follows that line's running times and dwells between the junctions, and takes the speed where the line does not drive.
5. **Weight of each direction** shares the wave between the two directions: 100 % gives the widest band towards the last junction, 50 % shares it equally.
6. **Use this plan in road runs** sends the plan to the [road simulation](road-simulation.md#corridor-signal-plans).

The plan shows at once, before any run: the **common cycle**, the green band each way, and per junction its own cycle, the green of the corridor street and of the cross streets, and the offset; and a **time-space diagram** with each light's green and red and the two bands.

How it is worked out (HCM 7th edition chapter 19; Webster 1958): each junction gets two stages, the corridor street and the cross streets. Its traffic is the busier of the morning and evening peaks of the street setups (or the street class's typical value), over the lanes coming in. Each junction's own cycle is Webster's, between `road.signal_cycle_min_s` (40 s) and `road.signal_cycle_max_s` (120 s); the corridor takes the longest of them. The green is split by the two stages' traffic, each at least `road.signal_min_green_s` (7 s), with `road.signal_intergreen_s` (5 s) between them. The offsets are searched second by second for the widest bands, weighted by direction. All values are in **Project preferences → Parameters**.

On the map, streets are coloured by how well buses and trams are protected from traffic: green for a separated bus or tram lane, blue for a painted one, orange for a main road where they run in traffic, grey for other streets. Streets you set up have a dark outline and are listed under **Streets set up**; tap one in the list to go to it.

## Traffic counts and a car matrix

Traffic counts and a car matrix give the [road simulation](road-simulation.md#background-traffic-from-a-matrix) real background traffic. They are saved with the project.

**Count on the map.** Tap one street, or one junction from zoom 16. Under **Traffic counts here**, pick the **Direction** (towards the compass point the cars drive, or **Both ways**; a one-way street has one), type **From** and **To** (HH:MM) and the **Cars counted** in that time, and click **Add count**. A street count is every car passing in that direction; a junction count is every car entering the junction. A place can have several counts, for different times or directions.

**Counts from a file.** **Upload counts (CSV)** under **Traffic counts** reads one count per row, with commas, semicolons or tabs between the fields and an optional header row:

| Column | Example | Meaning |
| --- | --- | --- |
| name | Main Street | Shown in the lists and results |
| kind | street | `street` or `junction` |
| longitude, latitude | 13.405, 52.520 | Where the count was taken (WGS 84) |
| direction | NE | Degrees from north, or N, NE, E, SE, S, SW, W, NW; empty for both ways or a junction |
| from, to | 07:00, 09:00 | The time counted |
| cars | 1240 | Cars counted in that time |

A count from a file goes on the nearest street within 60 m that cars may use, in the given direction; a junction count on the nearest junction. Rows that cannot be read are listed by number; at most 5,000 counts are kept.

**Car matrix.** **Upload car matrix (CSV)** reads the columns from zone, to zone and cars an hour (an optional header row). The zones are the ids of the project's demand zones: the zones drawn for the [demand model](demand-model.md), or those of the latest full simulation's Ridership step. One matrix is kept; a new upload replaces it, and **Remove car matrix** takes it away.

## The street layout on every map tab

The **Simulator**, **Create** and **GIS** tabs, and the map tabs of plugins, draw the streets the same way, with your setups applied. Only the GIS tab's street setup changes them; the other tabs only show them.

| Zoom | What the map shows |
| --- | --- |
| Below 13 | The basemap's own roads |
| 13 to 16 | Streets as lines, main roads wider: coloured by transit priority as above in the GIS tab, grey on the other tabs |
| 16 and closer | Lanes, junctions (amber where there are traffic lights), road markings and tram rails in the street |

Bridges are drawn over the streets they cross, with a dark edge. Tunnels are dashed and faded, under the streets above them. Both follow OpenStreetMap's `bridge`, `tunnel` and `layer` tags.

Each part has its own row under **Street layout** in the map's **Layers** list: **Bridges**, **Road markings**, **Lanes**, **Junctions**, **Streets** and **Tunnels**. Switch a row off to hide that part on every tab, or lower its opacity to fade it.

From zoom 13 to 16 the street lines of a project with imported OpenStreetMap data load at once for the whole view. Projects without an import load them tile by tile. Streets loaded once stay loaded when you switch between tabs.

The setups are saved in your browser for this project, until projects keep their drawings on the server.

## What changes

**Buses, BRT, trolleybuses and intercity buses** (street line tool). On main roads (trunk, primary and secondary roads), buses in the general traffic take about 25 % longer than at the speed limit at peak, and buses in a painted bus lane about 8 % longer (`street.mixed_traffic_delay_share` and `street.bus_lane_delay_share` in the assumption library). Owners and Editors can change both values for the project under **Project preferences → Running time in traffic**; the street line tool, the railway tool and the texts in this tab then use the project's values, and **Use the library value** goes back to the default. The values are saved with the project. A separated bus lane or a busway has no delay. The delay is part of the running time, the cycle and the vehicles needed. The panel's **Reliability** line shows how much of the circuit runs in traffic and in bus lanes. When at least 200 m runs in main-road traffic, a check names those roads.

**What a custom layout means for traffic.** Lanes cars may use are the general traffic lanes in each direction; their directions make the street one-way or two-way. A lane of buses (or taxis) without cars is a bus lane. A bus, tram or bike lane of its own counts as separated when parking, a traffic island, a green strip or protection is next to it, and as painted otherwise. A street with no lane for cars is closed to cars, lorries and their traffic, and buses on it are not held up. A street with no lane buses may use is closed to buses: bus routes go round it. A tram has its own lane when, in each direction it runs, a lane without cars carries it; a tram sharing a lane with cars runs in mixed traffic.

**Trams** (railway tool). A tram in the traffic of a main road gets a warning: it is held up in traffic jams and can be stuck in gridlock. Setting the street to **Own lane** resolves the warning. A painted own lane leaves a note that cars still get in the way; **Kerb or barrier** removes it too. The same delays as for buses apply to the tram's running time: about 25 % longer than at the speed limit in a main road's traffic, about 8 % in a painted own lane, and none in a separated own lane or off main roads. Railway operations use them in the timetable's running and blocking times, and in the simulator the tram keeps to the traffic's pace there. The track topology gives each street-running stretch whether it is separated, whether the planner set it (`source`), and the expected delay share in traffic (also per section, `traffic_delay_share`).

**Cyclists**. Where a tram runs in mixed traffic without a bike lane, cyclists ride along the rails, and a wheel caught in the groove is a common cause of falls. It is a warning on main roads and a note elsewhere. A bike lane resolves it.
