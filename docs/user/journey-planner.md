# Journey planner

Benchmark your network: how long does it take to get from A to B, and how does that change through the day? The design is in [ADR-0034](../adr/0034-journey-planner.md).

## Start

1. Click **Journey planner** in the top bar. The panel opens on the right.
2. Choose the network to route on:
   - the **street line** you drew in the street line tool (draw it first, then open the planner; it runs at its headway off-peak and twice as often in the peaks, which are the project's weekday peaks from **Project preferences → Calendar and years** (by default 07:00–09:00 and 16:00–19:00), from its first to its last departure), and/or
   - the **rail lines** of the railway tool, as the last **Run simulation** in Sim Lab planned them (see _Rail timetables_ below): they appear under **Network** as _Rail lines from the railway tool_, and the checkbox leaves them out.
3. Click **A**, then click the map; **B** is armed next, so click the map again for it. Until both are chosen you can click **A** or **B** to pick it again or drag its marker. Once both are chosen they stay as they are; **Clear** removes them and starts over with A.
4. Pick **Depart at** or **Arrive by** and a time.

## What you see

- **Total time**, the arrival (or departure) time and the number of changes.
- **The split** as a bar and a list: walking, waiting for the first vehicle, in vehicle, walking and waiting at changes, and (arrive-by) how early you arrive. The parts add up to the total.
- **Leave at …**: when leaving at the asked time means waiting at the stop, the latest time to leave and still make the same vehicles, with the door-to-door time.
- **Itinerary**: every walk, wait and ride, with line, stops and platform. _Timed connection_ marks a guaranteed connection at a node. _Short trip_ marks a trip that ends at another station than most trips of its line in that direction, such as a train whose part after a reversal could not run, and names where it ends.
- **Alternatives**: slower journeys with fewer changes, if there are any.
- **Through the day**: the same question every 5–60 minutes from 04:00 to 01:00, as stacked bars. Hover a bar for its split; click it to plan that time. **Show as table** lists the numbers. Fastest, median and slowest times are shown above the chart.

## Rail timetables

The railway operations planner turns a railway design and its lines into exact, conflict-free trains. Draw the lines in the railway tool under **Service lines** (see [the railway tool](railway-tool.md#service-lines)) and press **Run simulation** in Sim Lab, which plans the trains and saves the timetable; the journey planner then routes on the trains. Each scenario keeps the timetable of its own latest Run: the journey planner rides the trains of the scenario shown, and a line under **Network** names the scenario and when its Run was (_Scenario 2030 network · Run of 25 Dec, 08:00_). A scenario that has not run yet has no trains on weekdays; the line then says to Run it.

Each platform edge is a stop at the middle of the edge, named after its station. Trains and street lines connect at stations:

- all platforms of one station (and station parts with the same name) are one station;
- a street stop with the **same name** as a station is part of it when it is within 600 m (_Same-name stops are one station within_ under **Walking and changing**). The naming tool gives a bus stop beside a station the station's name, so this happens without extra work. The network line under **Network** says how many stops were joined this way.

Changing within a station is the walk between the two stops plus 60 s for stairs or lifts.

## Walking and changing

The walk from A to a stop, the walk from a stop to B, and a walk all the way follow the streets: the planner loads the walkable streets round A and B (the walk network of [walk coverage](gis-walk.md)) and takes each walk's length and time from its path, at 4.5 km/h, slower on slopes, with the wait at signalised crossings. Which stops are in reach is still decided by the straight-line distance (1000 m). The first answer after you set A and B uses an estimate (straight-line distance × 1.3) and is replaced as soon as the streets are loaded; the note under **Walking and changing** says which of the two applies. The estimate stays where the streets cannot be loaded or a point is more than 250 m from any walkable street, and for the walk between two stops at a change.

Under **Walking and changing** you can set the walking speed, the longest walk to a stop (1000 m) and at a change (400 m), how far apart two stops with the same name may be and still be one station (600 m), the time to change at one stop (60 s) and the most vehicles in a journey. Changing between two platforms of one station adds 60 s for stairs or lifts unless the timetable gives the time. Where a vehicle ends its trip and goes on as the same line's next trip from the same stop (a bus line turning at its end, a loop line coming round, or a train continuing in its vehicle block), you stay on board: it counts as one ride, with the time at the end stop as time in the vehicle. All defaults are in the assumption library (`demand.walk_speed_kmh`, `journey.*`).

When no journey by public transport exists (A or B is farther from every stop than the longest walk to a stop, or nothing runs at that time), the planner shows the walk all the way instead, however long, and says why.

## Step-free journeys

Tick **Step-free journeys only** under the time to plan journeys that board and leave vehicles only at step-free stops. A stop is step-free when the stop or platform drawn beside it (within 50 m) has **step-free access**, a **lift** or a **ramp** recorded in the Create tab, or, for a stop of an imported GTFS feed with no drawn stop beside it, when the feed says a wheelchair user can board there (`wheelchair_boarding` 1, or its station's). A stop with nothing recorded counts as **not** step-free, so record the facilities of your stops first. Walks from A, to B and at changes then avoid steps.

## Getting to the first station by bicycle or car

**To the first station** chooses how the journey starts:

- **On foot**: walks, as above.
- **By bicycle**: rides along the streets and paths open to bicycles to a stop with **bike parking** recorded in the Create tab, at 15 km/h, at most 3 km, plus 2 minutes to park and lock the bicycle (`analysis.cycle_speed_kmh`, `demand.bike_ride.max_m`, `demand.bike_ride.parking_min`).
- **By car**: drives along the streets open to cars to a station marked **Park and ride** in the Schematic tab (click a station there and add the status), at 30 km/h with junctions included, at most 8 km, plus 5 minutes to park and walk to the platform (`journey.park_ride.car_speed_kmh`, `journey.park_ride.max_m`, `journey.park_ride.parking_min`).

All six values can be changed in **Project preferences → All parameters**. The planner routes to the nearest 8 such stations within reach and starts the journey with whichever drive or ride gets to B soonest; walking from A stays possible when it is quicker. The itinerary shows the drive or ride, then parking, and the map draws it along the streets. A note says when no station of that kind is within reach, and the journey then starts on foot.

## Fare

Under the split, the journey's fare is one ticket under the project's fare structure from the Fares table (Tables tab), with changes free:

- **flat**: the flat fare;
- **zonal**: the fare of the first zone plus each further tariff zone the rides pass, from the zones drawn on the Schematic tab's network map (a stop outside every zone counts as a zone of its own; without zones, one zone);
- **distance**: the base fare plus the kilometres on board, measured from stop to stop, up to the maximum fare.

The fares are the project's own where it set them, else the assumption library's. They show in the project's currency once the cost tables have run, and in 2023 international dollars until then.

## Limits

Delays, crowding and staying seated when a vehicle continues as another line are not modelled yet. Fares are single tickets: passes, discount groups and fares that differ by mode are not used. The drive to a park and ride station takes one speed on every street, and one-way streets are driven both ways; the streets it uses are those of the walk tiles, which hold no motorways. Stations whose streets would take more than 64 map tiles are left out. On the map, the walks from A and to B are drawn along the streets, rides on a street line along the streets it runs on, and rides on the railway along its tracks. Walks at a change, rides on imported GTFS lines, cable cars and ferries are drawn as straight lines between stops, and so are the lines of the network behind the journey. The journey times in the benefit tables and those the AI agent tools give still use the straight-line estimate for every walk.
