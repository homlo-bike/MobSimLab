# Sim Lab: street lines in traffic

See how your street lines run in traffic: every bus, BRT vehicle and trolleybus leaves its depot slot, drives its trips through the street network with the cars and the traffic lights, stops at each stop for as long as its passengers take to get off and on, and goes back to its depot. The run uses [Eclipse SUMO](https://eclipse.dev/sumo/) on the server's background worker and is saved with the project, with a replay you can play on the map. This is Phase 5 of the [implementation plan](../architecture/12-implementation-plan.md).

## Start

1. Open a project and click **Sim Lab** in the top bar. In **Test the system**, choose **Full simulation**.
2. Leave **Simulate street peaks** ticked (it is on by default). The street peaks run only in a full simulation, not in a one-period test.
3. Owners and Editors press **Run simulation** ([What Run does](simulator.md#what-run-does)). Viewers can open saved simulations.

The street lines then run in traffic in the morning peak (07:00–09:00) and the evening peak (16:00–18:00), each as a step of the simulation (**Street peak, morning peak** in the message console). Each peak starts with 30 minutes of service before it, so the vehicles are spread along the lines when it does; measures count the peak only. The seed is 1, so the same project gives the same run.

The run takes every routed [street line](street-line-tool.md) with at least two stops and a departure in the period. A line that is not routed or has no departures is left out, with the reason. A line whose depot has no layout yet (see the depot tool) runs too, but its vehicles start and end on the street next to the first stop.

Saved runs work as in [Saved simulations](simulator.md#saved-simulations): they keep running when you close the tab, every project member can open them, and Owners and Editors can **Stop**, **Run again** and **Delete** them. While a run goes, the panel shows the step: building the street network, planning the vehicles, adding the background traffic, and the simulated time.

## What it simulates

- **Streets.** The OpenStreetMap streets around the lines and depots, with 600 m of room, as the GIS tab loads them. The street setup of the GIS tab is applied first: one-way or two-way, the number of traffic lanes, and a bus lane on the kerb side of each direction; or a custom layout, with its own lanes in each direction, its bus lanes where they are, and no cars where it has no lane for them. Traffic lights come from OpenStreetMap; SUMO times them (actuated signals).
- **Depots.** The depot layout of each depot the lines use: its gates, aisles and lanes, joined to the nearest street. Every vehicle with a slot stands in it from the start of the run until it leaves, and again after its last trip until the end, so buses driving in the depot have to wait for parked ones in their way. On each lane the vehicles parked there swap the lane's slots so that the first to leave stands nearest the way out. A vehicle coming back parks in the slot farthest along that it can reach without passing a parked one; when a vehicle that leaves later still stands near the lane's start, it counts as back once it reaches the lane, and the same when it is held up on its lane for two minutes after its service because the vehicles came back in another order. On a lane that other vehicles drive through, the parked ones stand off the lane. Vehicles that differ in length or share a slot on one lane cannot swap, so they come into the run when they leave and go when they are back. A battery bus starts its service full: what it used while parked is not counted.
- **Depot runs.** A vehicle with a depot does not follow the pull-out and pull-in runs drawn in the street line tool: those are the timetable's estimate. When it leaves its slot it takes the quickest way out through the depot gate to its first stop, with the traffic as it is then (SUMO's travel times measured on each street) and the rules for buses (bus lanes, turn bans, one-way streets, vehicle limits); after its last trip it does the same from the last stop back to its slot. Standing in a jam on the way for a minute, it looks for another way, at most once a minute. A way found in traffic only uses the depot yard where the vehicle was going anyway, so it never drives down a yard lane where other buses stand parked. A vehicle without a slot goes back in through a depot gate. From the first stop on it keeps its line's route. Each line's results show the depot runs as driven next to the drawn ones, and how often a vehicle took another way. A line without a depot still starts and ends on the street where its drawn runs start and end.
- **Vehicles.** Each line's vehicle (length, width, top speed, weight) from the street line tool. It speeds up at the mode's starting acceleration (`mode.acceleration_ms2`, 1.2 m/s² for buses) and brakes at its service braking (`mode.service_braking_ms2`, 1.25 m/s²), both in **Project preferences**. With a catalogue vehicle, acceleration above walking pace is also limited by its power: the share `road.traction_efficiency` (0.85) of its rated power reaches the wheels, and the vehicle can add no more speed than that power gives at its running mass (see Energy below). A 107 kW minibus and a 270 kW articulated bus no longer speed up alike. The line's departures in the period (and the service before it) go to the fewest vehicles that can run them, each taking the next trip it is back in time for. A vehicle drives out of its depot to the first stop, its trips round the line's circuit from the first end stop, and back to its depot.
- **Stops.** At every stop the vehicle stands for as long as its passengers take to get off and on (see [Dwell at stops](#dwell-at-stops)), and at least the line's **dwell** time (street line tool, service). At the end stops it also waits for its planned departure.
- **Background traffic.** Cars on every street. On a street with traffic peaks set in the GIS tab, the morning and evening values are the cars per hour per direction in those peaks; elsewhere the project values `street.peak_cars_*_vph` by road type apply. Outside the two peaks the traffic is a share of the peak value, 60 % by default; change it in **Project preferences → Road simulation** (`road.off_peak_traffic_share`). Where a street uses its road type's value, the run cuts it to 80 % of what the junction at its end lets through: a side street that gives way gets its cars only into the gaps of the main road's traffic, and a left turn without traffic lights waits for gaps in the oncoming traffic. A street's own peak values from the GIS tab are kept as you set them. Cars are not shown in the replay.
- **Level crossings.** Where the railway drawn in the railway tool crosses a street (its level crossings, found with the streets under it), the trains close the street. Each crossing closes for as long as one train takes (warning time, the train passing at line speed, barriers rising: the topology's `road_closure`) and as often as the railway tool assumes for it, at its peak rate inside the project's peaks and its off-peak rate outside them, with the trains evenly spaced. Buses and cars wait at the closed crossing as at a red light. The results list each crossing with its closures in the run, how long it was closed, the longest queue and the time the lines waited there; the lines' waits there also show among the places where they lost time. Footpath crossings are left out, and so is a crossing on a junction of streets (the junction keeps its own control). When the railway runs with the road run (its trams run in the streets, see below), its own trains close the crossings as they come instead: the warning lights come on when a train asks the crossing to close, the street is closed until the train has passed, and a late or held train closes it late. A crossing the railway does not know keeps the assumed closures, and so do all of them if the railway stops during the run.
- **Trams in the streets.** Where the railway drawn in the railway tool runs along a street (its street-running stretches), its trams run among the buses and cars there. The railway's own simulation runs the day of its service lines and hands each tram to the road run where the track enters the street. The street gets the tram's lane: in mixed traffic, the lane next to the middle of the street; on a reserved track, a lane of its own beside it. The tram drives with the traffic, stops at its tram stops and leaves the street at the far end, where the railway's simulation takes it back. A tram waits at the start of the street until there is room on its lane, and it stops short of the end of the street until the railway has set its route beyond. Trams on a pedestrian street, or on a stretch the run cannot find on the map, run on the railway's own timing, and a note says so. The run's notes say how many stretches had trams in the traffic; the run leaves the trams out, with a note, when the railway cannot be planned. **Street trams** in the results lists each tram line on the streets in the reported period: how many trams drove there, the share that left their stops there at most 2 min after the plan and how late they left on average, the time each tram stood at red lights and in traffic, and, when the run counts conflicts, the conflicts its trams were in. The replay shows the trams in purple, named in its legend, while they are on a street; they come from and go back to their own track.
- **Energy.** Battery buses and trolleybuses run with SUMO's battery model: driving, air drag, rolling, regenerative braking and the heating and air conditioning load (`energy.hvac_power_kw`). Batteries start full, with the size of `road.battery_capacity_kwh`. Trolleybuses charge under the overhead wire (streets tagged with a trolley wire in OpenStreetMap) at `road.trolley_wire_charge_kw`. A vehicle whose battery runs empty stops where it is. The streets climb and fall with the ground (the project's terrain heights, from the same source as the GIS terrain), so climbs use more energy and descents give some back. Each vehicle runs at its gross weight less the passengers it does not carry on average: `road.passenger_load_share` of its places full (a quarter by default), `road.passenger_mass_kg` each (75 kg). If the ground heights do not load, the run uses flat streets and its notes say so.

### Background traffic from a matrix

**Background traffic** chooses, for each run, where the cars come from:

- **Street peaks** (the default): each street's peak values, as above.
- **Demand model**: the car trips of the [demand model](demand-model.md) run picked in the Tables tab. Each period of that run (morning peak, midday, evening peak, evening, night) gives the trips in its hours: car person trips divided by `demand.car_occupancy`.
- **Uploaded matrix**: the car matrix from the [GIS tab](gis-streets.md#traffic-counts-and-a-car-matrix), in cars an hour for the whole run. Rows with a zone the project does not know are left out, and the panel says how many.

With a matrix, cars start and end on streets within `road.matrix_connector_m` (300 m) of their zone's centre, and SUMO finds each car's fastest route (`duarouter`). When the GIS tab has traffic counts in the run's hours, the cars' routes are then fitted to them with SUMO's `routeSampler`: it keeps the matrix's routes and adds or drops cars on them until the counted streets carry the counted cars. A junction count is shared among the streets entering it as the matrix's cars use them.

During the run every car looks for a faster route every `road.reroute_period_s` (60 s), from the travel times it has seen. So when a lane goes to buses, cars move to other streets as they would in a few weeks. 0 turns this off.

A matrix of more than 200,000 cars in the run is thinned evenly, and the run says what share it kept.

### Dwell at stops

The run works out how long each vehicle stands at each stop from the people boarding and alighting there, with the dwell model of the rail side (TCQSM chapter 6, [07 §3.3](../architecture/07-simulation.md)):

- **Passengers.** A stop's weekday boardings are the ones the system test uses for its passenger loads: your own number for the stop (shared among the run's lines that call there), else the riders of the latest full simulation's [demand model](demand-model.md) step, else the Tables tab's ridership estimate. Each hour of the run carries its share of the day (`benefit.ridership.peak_hour_share` in a peak hour), the busier direction carries `benefit.ridership.peak_direction_share` of it in a peak hour, and the people who board at a stop ride to the line's other stops in proportion to their boardings. Each departure of the hour gets the same number of people at a stop: the hour's riders divided by the hour's departures.
- **Doors.** Each street line sets its **Door channels** in the street line tool (service): the doors on one side, a door wide enough for two people abreast counting twice. Unset, it is `dwell.door_channels_per_100m` of the mode over the vehicle's length (40 per 100 m for a city bus, so 5 for a 12 m bus; 50 for BRT; 16 for an intercity bus).
- **Fares.** Each street line sets how **fares are paid**. *On board, at the front door* (the default for buses, trolleybuses and intercity buses): everyone boards through the front door, `dwell.board_s_per_pax_on_board_fare` each (3.5 s), while the others get off through the other doors. *Off board, at every door* (the default for BRT): everyone uses every door, `dwell.board_s_per_pax` each (2.5 s for a bus).
- **Dwell.** Door opening and closing (`dwell.door_open_close_s`) plus the time the busiest door takes: with fares off board, `dwell.door_peaking` × (boarders × boarding time + alighters × `dwell.alight_s_per_pax`) / door channels; with fares on board, the longer of boarders × the on-board boarding time and `dwell.door_peaking` × alighters × alighting time / (door channels − 1). A vehicle with a single door channel lets people off, then on.

The line's own dwell is the least a stop takes, and the timetable keeps it, so busy stops make vehicles late: it shows in the punctuality, delays and bunching. A line keeps its own dwell at every stop when the project has no boardings for it, or when its stops do not follow its two directions (or its loop) in order.

Vehicles never jump ahead: a vehicle stuck in a jam stays stuck (no SUMO teleports), and a vehicle standing still for 5 minutes away from a stop and not at a red light is reported as a gridlock.

## Results

**Run** sums up the whole run: vehicles back in their depot at the end, teleports (should be 0), gridlocks, background cars, the street network's length and its junctions with traffic lights (lights closer than 20 m apart run as one, but count as separate junctions; junctions only a few metres apart are joined into one junction, and the run then says how many of the junctions you gave lights are in the model), and how much faster than real time it ran.

Each line shows, for the period:

| Measure                          | Meaning                                                                                                    |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Trips in the period              | Trips run round the whole circuit / trips planned.                                                         |
| Circuit, planned → simulated     | Planned time round the circuit (legs, dwells and layovers) and the average simulated time.                 |
| Average speed                    | Circuit length over the simulated circuit time.                                                            |
| Departures on time               | Share of departures from stops at most 2 minutes after the plan.                                           |
| Delay, average / 95 %            | Departure delay at stops.                                                                                  |
| Bunched                          | Share of following departures from the same stop less than half the planned gap apart.                     |
| Lost in traffic, per trip        | Time standing (under 0.5 m/s) away from stops and red lights.                                              |
| Lost at traffic lights, per trip | Time standing at a light that is not green.                                                                |
| Dwell at stops, line's / average | With dwells from passengers: the line's dwell and the average dwell at its stops (not the first stop of a trip). |
| Longest dwell                    | With dwells from passengers: the longest planned dwell of the period, and its stop.                        |
| Energy                           | Battery and trolleybus lines: kWh per km and in all, the lowest battery charge, and vehicles that ran out. |
| Depot run out / back             | Lines with a depot: the average way driven on the streets, from leaving the depot yard to the first stop's street and from the last stop's street back to the yard, next to the drawn run measured the same way. |
| Rerouted in traffic              | How many times a vehicle took another way on a depot run than it had planned (shown when it did). |

**Events** lists gridlocks, vehicles that ran out of charge and vehicles not back in the depot by the end, with the time.

### Junctions on the lines

Every run reports the junctions the street line vehicles drive through that have traffic lights, give way to a main road, have stop signs or are a roundabout, where three or more streets meet. Junctions without any rule (right before left) are left out.

On the map each junction is a dot coloured by its worst level of service, with the letter on it: green A (free flow) to dark red F (more traffic than it can take). The table lists every approach (a street coming in, with the direction it comes from) and lane group: lanes with the same turns (↰ left, ↑ through, ↱ right), and bus lanes apart. Click a column heading to sort by it, and a junction's name to show it on the map.

| Column | Meaning |
| ------ | ------- |
| Volume | Vehicles per hour through the junction from that lane group in the period, measured in the run. A bus or tram counts as `road.junction_bus_pce` cars (2). |
| Capacity | Vehicles per hour the lane group can take, from the Highway Capacity Manual, 7th edition (see below). |
| v/c | Volume over capacity. Above 1 the junction cannot take the traffic. |
| Delay | Time each vehicle lost on the approach lanes and in the junction, on average, measured in the run. |
| Queue (95 %) | The longest queue of standing vehicles on the lane group's lanes, from the stop line back, measured every 5 seconds; 95 % of the time it was no longer. |
| LOS | Level of service from the delay, with the HCM's limits: A up to 10 s, B 20, C 35, D 55, E 80 at traffic lights; A up to 10 s, B 15, C 25, D 35, E 50 at give way, stop signs and roundabouts. F above, and F whenever v/c is above 1. |

How capacity is worked out:

- **Traffic lights:** saturation flow (`road.junction_saturation_pcphpl`, 1,900 cars an hour per lane) times the share of the time the movement actually had green or yellow in the run, less the time lost each time it turns green (`road.junction_lost_time_s`, 4 s). Left and right turns take `road.junction_left_turn_factor` (0.95) and `road.junction_right_turn_factor` (0.85) of it.
- **Give way and stop signs:** each movement that waits gets the HCM gap acceptance capacity (equation 20-36) against the measured traffic of the movements it gives way to, with the HCM's critical and follow-up headways for cars.
- **All-way stops:** one car per `road.junction_allway_headway_s` (4 s) per lane, a simplification of HCM chapter 21.
- **Roundabouts:** the HCM entry capacity (chapter 22) against the measured traffic going round in front of the entry, for one or two circulating lanes.
- A lane shared by several movements gets the capacity of their mix.

All six values are in **Project preferences → Parameters** (search for "Junction report"). The report counts the period only; it is also in the Parquet download (`junctions`).

### Signal priority

Turn on **Signal priority** for a street line under _Service_ in the street line tool: the line's buses and trams then get priority at every traffic light on their route. Pick whether **every vehicle** asks for it or **only late ones**: a vehicle is late when it left its last stop more than `road.tsp_late_min` (2 min) after its timetable. In the GIS tab a junction can follow the lines, have its own setting, or be off (see [Signal priority at a junction](gis-streets.md#signal-priority-at-a-junction)). The railway's trams in the streets always ask for priority at the traffic lights on their way, with every action; a junction with its own setting or set to off applies it to the trams too. The trams' priority alone does not start the second run without priority, and that run keeps the trams' priority, so it compares only the lines' own.

A vehicle calls the lights when it is `road.tsp_detect_m` (100 m) before the stop line, or the junction's own distance. The lights then do the first that fits, of the actions allowed:

- **Hold the green:** the light is green for the vehicle; it stays green until the vehicle has gone through, at most `road.tsp_max_extension_s` (15 s) more per green.
- **Green sooner:** the light is red and the vehicle's green comes next; the current phase ends early, after at least `road.tsp_min_green_s` (7 s) of green, once per phase.
- **Extra green phase:** the vehicle's green is not next; after `road.tsp_min_green_s`, the lights go yellow (`road.tsp_yellow_s`, 3 s), give the vehicle's movement `road.tsp_insert_green_s` (8 s) of green, go yellow again and resume the phase that was cut short with the time it had left. At most once per cycle.

All six values are in **Project preferences → Parameters** (search for "signal priority"). A run with a line that has priority also runs once more without any priority, with the same traffic, so it takes about twice as long. **Signal priority** in the results then shows each line's circuit, time saved per circuit, time lost at lights and departures on time, without → with priority; and each light that gave priority: how often it was called, how often it held the green (and for how many seconds in all), brought it sooner or inserted a phase, and the delay per car on each approach without → with priority, with the extra delay. In a run of both peaks each peak has its own.

### Corridor signal plans

A corridor with **Use this plan in road runs** (see [Green waves along a street](gis-streets.md#green-waves-along-a-street)) runs its lights on the plan: one common cycle, each light's greens and its offset. Turning phases and yellows stay as SUMO built them; a light without a green of its own for the corridor street and for the cross streets keeps its own program, and the run says so. The run is done once more without the plan, with the same traffic, so it takes longer.

**Corridor** in the results then shows each line's time through the corridor each way, without → with the plan, and the time saved; each light's greens and offset, and the delay per car on the corridor street and on the cross streets, without → with the plan; and the time-space diagram with the plan's greens and the line vehicles' paths through the corridor in the run. Move the slider to see another part of the run.

### Traffic counts

With a matrix and counts, **Traffic counts** in the results compares each count with the run: the cars an hour counted and run at that place in that time, and the GEH, worst first (tap a place to see it on the map). GEH = √(2 (run − counted)² / (run + counted)) treats small and large flows alike; the summary gives the share of counts with a GEH below `road.count_geh_ok` (5). TAG unit M3.1 asks for more than 85 % for a base year model. A count that is not on a street of the run is marked **not found**. The summary also gives the cars from the matrix and after fitting.

### Both peaks in one run

A full simulation runs the morning peak (07:00–09:00) and the evening peak (16:00–18:00) on the same street network. Each peak gets its own departures, dwells from passengers, background traffic of that peak and its own service before it. The results show one peak at a time: switch between them with the two time buttons above the results. Every measure, the junctions and the map follow the peak shown. The replay shows the morning peak.

### Cars: fuel and exhaust

Every run adds up what the background cars burn and emit: car-kilometres, fuel, CO₂, NOx and particles (PM10, from the exhaust and from tyres, brakes and the road surface), for the whole network and for the 20 streets with the most CO₂. Every car counts as one car of a single emission class of HBEFA 4.2, the model built into SUMO. The class is **Road simulation: emission class of the cars in background traffic** in **Project preferences → Parameters**; the default is a petrol car of Euro 4. Pick the class closest to the fleet of your city: an old fleet emits much more NOx and particles than a new one. Buses, trams and trolleybuses of the lines are not in these numbers; their energy is in each line's measures.

To compare two designs, run a full simulation of each with the same emission class and compare the **Whole network** rows. A line that takes cars off the street only shows here if you also lower the cars per hour of its streets.

### Conflicts between vehicles

Leave **Count vehicle conflicts** ticked in Sim Lab to count near misses (it is on by default). The run takes longer (about three quarters more in our tests), so untick it when you need a faster run. A conflict is counted when:

- two vehicles come closer than 1.5 s to a collision (time to collision), or
- one would have to brake harder than 3.4 m/s² to avoid it, or
- two vehicles pass the same point within 2 s of each other (post-encroachment time).

Only conflicts that a bus or tram was in are counted: every bus and tram watches the vehicles round it, the cars do not watch each other. Watching every car took a city's morning peak, with cars queued side by side for an hour, to more memory than a worker has.

The limits are three parameters in **Project preferences → Parameters** (search for "conflicts"). The result gives the number in all, the number a street line vehicle was in, the split by kind (one behind the other, merging or changing lane, crossing) and the 20 junctions and streets with the most, each with **Show on map**.

Simulated drivers follow each other closely and never make mistakes, so the counts are not a forecast of accidents. Use them to compare designs and scenarios run with the same settings: a junction layout or signal plan with fewer crossing conflicts is the safer one of the two. Pedestrians and cyclists are not simulated, so conflicts with them are not counted.

## Replay

A finished run shows **Replay**. **Play** moves the line vehicles on the map at the chosen **speed** (1× to 300× real time); **Pause** stops, **Reset** goes back to the start, and the **time** slider jumps to any moment. At closer zoom each vehicle shows its line and number. A fading trail in its line's colour shows the way each vehicle came over the last 3 minutes.

Every line vehicle is on the map for the whole replay: parked in its depot slot until it leaves, then driving out of the slot, and back into its slot after its last trip. A vehicle that starts or ends on the street (its line has no depot, or it could not get into or out of the depot) stands where it starts until it leaves, and where it stops after it is done, instead of appearing or disappearing.

Every line vehicle is on the map for the whole replay: parked in its depot slot until it leaves, then driving out of the slot, and back into its slot after its last trip. A vehicle that starts or ends on the street (its line has no depot, or it could not get into or out of the depot) stands where it starts until it leaves, and where it stops after it is done, instead of appearing or disappearing.

Each vehicle is coloured by what it is doing, with a legend under the slider:

| Colour (default) | Vehicle                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------ |
| Green            | In service and on time: at most 1 minute late, or early.                                                           |
| Yellow           | In service and late: up to 3 minutes late.                                                                         |
| Red              | In service and later than that.                                                                                    |
| Dark grey        | Out of service on the street: pulling out of the depot to its first stop, or back from its last stop to the depot. |
| Light grey       | Parked in the depot.                                                                                               |

A vehicle is in service from reaching the first stop of its first trip until it leaves the first stop after its last trip. Its delay is that of its last departure from a stop, or, once the planned departure of the stop it is heading to or standing at has passed, the time since then if that is more. Change the minutes and the colours in **Project preferences → Visuals**. Runs saved before the stop times were recorded keep each vehicle in its line's colour; run them again to see punctuality.

## Download the results as Parquet

A finished run has **Download results as Parquet**: a zip of Apache Parquet tables for Python (pandas, polars), R, DuckDB and GIS tools. Tables with a place are GeoParquet 1.1: their `geometry` column holds points in WGS 84, which QGIS and GeoPandas open as a layer. Times are seconds after midnight.

| Table          | One row per                         | Columns                                                                                                                                                       |
| -------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lines`        | line                                | the measures of the results: vehicles, trips planned and run, circuit, cycle, speed, punctuality, mean and 95 % delay, bunching, time lost in traffic and at signals, dwells (`dwell_usual_s`, `dwell_mean_s`, `dwell_longest_s`, `dwell_longest_stop`), energy |
| `trajectories` | vehicle and replay frame (GeoParquet) | `vehicle`, `line`, `t_s`, `speed_kmh`, `heading_deg`, `charge_pct` (empty without a battery), `geometry`                                                      |
| `stop_times`   | vehicle and planned stop            | `stop_seq`, `kind` (first stop of a trip, along it, back at the first stop), `planned_departure_s`, `arrival_s`, `departure_s`, `delay_s`                     |
| `events`       | event (GeoParquet)                  | `kind` (`gridlock`, `energy_out`, `not_back`), `t_s`, `vehicle`, `line`, `geometry`                                                                           |
| `hotspots`     | place where time was lost (GeoParquet) | `kind` (`signal`, `street`, `junction`), `street`, `lost_s`, `lines`, `geometry`                                                                              |
| `car_emissions` | the whole network (no street name), then each listed street | `street`, `emission_class`, `car_km`, `fuel_kg`, `co2_kg`, `nox_g`, `pm10_g` |
| `conflicts` | place with conflicts (GeoParquet), only when they were counted | `kind` (`junction`, `street`), `street`, `conflicts`, `rear_end`, `merging`, `crossing`, `other`, `lines`, `geometry` |
| `priority_lines` | line with signal priority, only when a line has it | `line_index`, `line`, `priority_for` (`every_vehicle`, `late_vehicles`), `run_cycle_s`, `lost_signals_s`, `punctuality`, `mean_delay_s`, `trips_run`, each also with `without_` before it |
| `priority_junctions` | approach of a light that gave priority (GeoParquet) | `junction_id`, `junction`, `calls`, `green_extended`, `green_extended_s`, `early_green`, `phases_inserted`, `junction_delay_s`, `without_junction_delay_s`, `approach`, `approach_from_deg`, `delay_s`, `without_delay_s`, `geometry` |
| `corridor_lines` | line and direction through a corridor | `corridor`, `line_index`, `line`, `towards`, `passes`, `time_s`, `without_passes`, `without_time_s` |
| `corridor_junctions` | light of a corridor (GeoParquet) | `corridor`, `cycle_s`, `order`, `junction`, `at_m`, `planned`, `offset_s`, `main_green_s`, `cross_green_s`, `main_delay_s`, `without_main_delay_s`, `cross_delay_s`, `without_cross_delay_s`, `geometry` |
| `counts` | traffic count compared with the run (GeoParquet) | `count_id`, `name`, `kind` (`street`, `junction`), `towards_deg`, `from_s`, `to_s`, `counted_h`, `modelled_h`, `geh`, `geometry` |
| `junctions` | lane group of a junction approach (GeoParquet) | `peak_from_s`, `peak_to_s`, `junction_id`, `junction`, `control` (`signal`, `give_way`, `stop`, `allway_stop`, `roundabout`), `junction_los`, `junction_delay_s`, `approach`, `approach_from_deg`, `turns` (`L`, `T`, `R`), `bus_lane`, `lanes`, `volume_pcph`, `capacity_pcph`, `vc`, `delay_s`, `queue_p95_m`, `los`, `geometry` |

A run of both peaks has the junctions of both peaks in `junctions` (by `peak_from_s`), and the evening peak's other tables with `_peak2` after their name (`lines_peak2`, `events_peak2`, …).

A table with no rows is left out. Trajectories have one row per vehicle and replay frame: a few seconds apart, further apart for long runs with many vehicles. The files are not compressed: a day of a large network can reach tens of megabytes. They are written in your browser from the saved run. Single background cars are not in the tables, only their emissions. Stops are numbered in the order the vehicle serves them, without their names.

## Not yet

- Every departure of an hour gets the same number of passengers at a stop: there is no random variation between trips, and a late vehicle does not pick up the people who waited longer for it.
- Background traffic from a matrix uses one matrix for the whole run with **Uploaded matrix**, and the counts only adjust routes the matrix already uses: a count on a street no matrix route takes stays short.
- There is no live view while a run goes; the replay comes when it is done.
- The junction report takes the HCM's base values for cars: it does not adjust capacity for lane width, slopes, parking, people crossing or heavy vehicles other than the line vehicles, and permitted turns at traffic lights (that give way to oncoming traffic in their green) get the green share without the wait for gaps.
- Signal priority works with the lights' fixed plans as the run builds them; it does not model a light that adapts to traffic, and a vehicle calls on reaching the call distance, without a check-out detector after the stop line.
- A corridor plan has two stages per light (the corridor street, then the cross streets) and fixed times; it does not adapt to traffic, and its cycle and splits come from the street setups' peak traffic, not from counts.
- The run time target of NFR-PERF-04 has not been measured on a city-sized network yet.
