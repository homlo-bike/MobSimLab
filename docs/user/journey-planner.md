# Journey planner

Benchmark your network: how long does it take to get from A to B, and how does that change through the day? The design is in [ADR-0034](../adr/0034-journey-planner.md).

## Start

1. Click **Journey planner** in the top bar. The panel opens on the right.
2. Choose the network to route on:
   - the **street line** you drew in the street line tool (draw it first, then open the planner; it runs at its headway off-peak and twice as often in the peaks, which are the project's weekday peaks from **Project preferences → Calendar and years** (by default 07:00–09:00 and 16:00–19:00), from its first to its last departure), and/or
   - the **rail lines** published in the railway tool (see _Rail timetables_ below): they appear under **Network** as _Rail lines from the railway tool_, and the checkbox leaves them out.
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

The railway operations planner turns a railway design and its lines into exact, conflict-free trains. Draw the lines in the railway tool under **Service lines** and click **Publish timetable** (see [the railway tool](railway-tool.md#service-lines)); the journey planner then routes on the trains.

Each platform edge is a stop at the middle of the edge, named after its station. Trains and street lines connect at stations:

- all platforms of one station (and station parts with the same name) are one station;
- a street stop with the **same name** as a station is part of it when it is within 600 m (_Same-name stops are one station within_ under **Walking and changing**). The naming tool gives a bus stop beside a station the station's name, so this happens without extra work. The network line under **Network** says how many stops were joined this way.

Changing within a station is the walk between the two stops plus 60 s for stairs or lifts.

## Walking and changing

The walk from A to a stop, the walk from a stop to B, and a walk all the way follow the streets: the planner loads the walkable streets round A and B (the walk network of [walk coverage](gis-walk.md)) and takes each walk's length and time from its path, at 4.5 km/h, slower on slopes, with the wait at signalised crossings. Which stops are in reach is still decided by the straight-line distance (1000 m). The first answer after you set A and B uses an estimate (straight-line distance × 1.3) and is replaced as soon as the streets are loaded; the note under **Walking and changing** says which of the two applies. The estimate stays where the streets cannot be loaded or a point is more than 250 m from any walkable street, and for the walk between two stops at a change.

Under **Walking and changing** you can set the walking speed, the longest walk to a stop (1000 m) and at a change (400 m), how far apart two stops with the same name may be and still be one station (600 m), the time to change at one stop (60 s) and the most vehicles in a journey. Changing between two platforms of one station adds 60 s for stairs or lifts unless the timetable gives the time. Where a vehicle ends its trip and goes on as the same line's next trip from the same stop (a bus line turning at its end, a loop line coming round, or a train continuing in its vehicle block), you stay on board: it counts as one ride, with the time at the end stop as time in the vehicle. All defaults are in the assumption library (`demand.walk_speed_kmh`, `journey.*`).

When no journey by public transport exists (A or B is farther from every stop than the longest walk to a stop, or nothing runs at that time), the planner shows the walk all the way instead, however long, and says why.

## Limits

Delays, fares, step-free routing, crowding and staying seated when a vehicle continues as another line are not modelled yet. On the map, the walks from A and to B are drawn along the streets, rides on a street line along the streets it runs on, and rides on the railway along its tracks. Walks at a change, rides on imported GTFS lines, cable cars and ferries are drawn as straight lines between stops, and so are the lines of the network behind the journey. The journey times in the benefit tables and those the AI agent tools give still use the straight-line estimate for every walk.
