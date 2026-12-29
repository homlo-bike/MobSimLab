# Demand model

The **Tables** tab's **Demand model** section forecasts trips on a weekday with a four-step model: trip generation, distribution, mode choice (public transport, car, walking and cycling) and assignment to the streets and the published lines. It runs on the server with [AequilibraE](https://www.aequilibrae.com) for the morning peak, midday, evening peak and evening. The design is in [ADR-0019](../adr/0019-demand-model-aequilibrae.md) and [09 §2](../architecture/09-planning-models.md).

Every value the model uses (trip rates, period shares, gravity parameters, mode choice coefficients, value of time, road capacities and speeds, convergence limits) is in **Project preferences → Demand model**, with the library's range and sources. Change any of them for the project, or set it back.

## Zones

The model area is everything within `demand.area_buffer_m` (2 km by default) of the project's lines (street lines, and the rail service lines planned by Run in Sim Lab). Automatic hexagons cover it. Their size is the smallest of the H3 sizes (about 0.1, 0.7, 5 or 36 km²) that keeps the count within `demand.zone_max_count` (600 by default). There is nothing to upload, draw or type: the zones load and fill by themselves when the lines change.

Each zone is filled in this order:

- **People:** the population density of the GIS tab's region the zone lies in, else the project's population layer (WorldPop by default), else the floor area of OpenStreetMap homes. A zone none of these reach gets the mean density of the zones that have people, so no zone is left empty.
- **Workers:** the region's share of residents with a job, else the World Bank's employment share. **Children:** the World Bank's share under 15.
- **Jobs:** a region's jobs, shared between its zones by area; else the floor area of OpenStreetMap shops, offices and other workplaces, as in the benefit tables.
- **Schools, universities, hospitals and clinics:** OpenStreetMap places.

The **Summary** shows the people, jobs and trips a weekday of the zones (the trip rates in Project preferences), and how many zones use your region numbers. In the **GIS** tab, **Demand zones** shows the zones on the map, coloured by the distance to the nearest stop.

## Running

The model runs as part of **Run simulation** in Sim Lab; the Demand model section has no run button of its own. Until a full simulation has run, **Riders** shows the Tables tab's quick estimate: riders a weekday per line and the busiest stops. Demand runs made before, or started by the [AI agents](ai-agents.md), stay readable under **Saved runs**; **Back to simulation** shows the simulation's riders again.

### In a simulation

With **Ridership estimates** checked, **Run simulation** in Sim Lab runs the demand model first, on the server, as the step **Ridership**. It sends the zones, the planned lines (their stopping patterns, running times and headways in each period) and the country's GDP per person and price level, and the server adds the OpenStreetMap streets around the zones. A full simulation runs the full model. A one-period test runs a quick estimate: the zones are grouped into at most 200 squares (each keeps the people and jobs of its zones), the road assignment stops at a relative gap of 1 %, and the appraisal's users' benefit is left out; it takes seconds instead of a minute. The simulation's result says the day's trips and how many of them go by public transport. A full run is calibrated to the observed figures; a quick estimate is not. When the model cannot run (no zones, zones over too large an area for one run, or their streets cannot load), the rest of the simulation still runs and its result says why. The street peaks of the simulation drive the model's car trips as their background traffic (the periods that overlap each peak and its warm-up), unless the street lines' traffic has a car matrix of its own.

The riders of a finished full simulation with a Ridership step are the scenario's ridership: the newest one of the scenario shown, unless an older one was chosen with **Show in Tables** in Sim Lab ([Where the ridership comes from](network-tables.md#where-the-ridership-comes-from)). The Tables tab names the run it reads, and everything listed under [Using the results as the project's ridership](#using-the-results-as-the-projects-ridership) takes them. A one-period test's quick estimate never counts.

The trains of the simulation stand at each station as long as the simulation's own riders need: once the Ridership step has run, its boardings at each station (shared among the lines that call there) replace the estimate the page worked the dwells out from, as in [Sim Lab](simulator.md#passenger-loads) (boardings you typed for a station still come first). The dwell of each station is the longest of the period's hours, or of the morning peak in a full simulation.

## Cycling, walking and getting to the stops

The model counts what makes walking, cycling and reaching a stop easier or harder. Every value below is in **Project preferences → Demand model → Catchment**.

- **Cycle lanes and tracks.** A metre on a separate track counts as less than a metre on a plain street (`demand.cycle.factor.track`), a painted lane a little less (`demand.cycle.factor.lane`), and a main road without either counts as more (`demand.cycle.factor.busy_road`). Lanes and tracks come from OpenStreetMap (`cycleway=*`) and from the bike lanes you set up in the GIS tab's street setup, where **separated** makes a track.
- **Street setup.** The traffic lanes and bus lanes you set in the GIS tab change road capacity. A bus lane is not a car lane.
- **Pedestrian streets.** Walking along a pedestrian or living street counts as shorter (`demand.walk.pedestrian_factor`). A car trip into a zone takes longer by `demand.pedestrian_zone.car_min` times the share of the zone's streets that are pedestrian.
- **Bike and ride.** People with a bicycle may ride up to `demand.bike_ride.max_m` to a stop with a bike parking within `demand.bike_ride.parking_max_m`, and park (`demand.bike_ride.parking_min`). Bike parkings come from OpenStreetMap.
- **Shared bikes.** Where a shared-bike station is within `demand.shared_bike.station_max_m` of both ends, people without a bicycle can cycle too, and everyone can ride a shared bike to or from a stop. Each ride takes unlocking time and a fare. Stations come from OpenStreetMap.
- **Step-free stops.** Boarding at a stop recorded in Create without step-free access, a lift or a ramp costs more for the share of riders who cannot use steps (`demand.step_free.share`, `demand.step_free.penalty_min`). Stops with no recorded features are not penalised.

## Crowding in the assignment

Riders avoid full vehicles. When a line's places per vehicle are known (a train's places times its units, a street line's `mode.vehicle_capacity`), the public transport assignment runs in rounds (`demand.transit.crowding.rounds`, 5): each round weighs a minute on board each section by how full it was, and assigns again; the loads are the average of the rounds (Spiess and Florian's optimal strategies, method of successive averages). A minute weighs 1 up to the load factor `demand.transit.crowding.start_load_factor` (0.5, riders over places), rises in a straight line to `demand.transit.crowding.full_multiplier` (1.6) when every place is taken, and stops at `demand.transit.crowding.max_multiplier` (2.5), after Wardman and Whelan's review of crowding values. Cable car and ferry lines have no places and are not weighed. The values are in **Project preferences → Demand model → Assignment**. Set the rounds to 0 to assign once without crowding.

## Results

After a full simulation, **Riders** shows for each line the boardings a weekday, the peak load an hour and the busiest stretch of the day, and the busiest stops. The Ridership step also keeps each section's load factor by period (riders over places) for the system test, and the pairs of zones public transport serves badly for [Suggest lines](street-line-tool.md#suggest-lines) in the street line tool.

## Model fit

**Tables → Demand model → Model fit** checks the model against what was observed. It compares the weekday boardings of the full simulation the Tables tab reads with two kinds of observation:

- **Boardings per stop**, typed by stop name for all lines together. The Tables tab uses these in place of its own estimate, and Sim Lab's runs calibrate the demand model to them (every stop of that name together).
- **Observed counts**: weekday boardings of lines and stops that an AI agent imported from CSV (`import_observed_counts`). Runs calibrate to these too, and **Remove counts** clears them after asking (only an agent can import them again). A line is matched by id, else by name; a stop by id, else every stop of that name together. When a stop has both an imported count (by its id or its name) and typed boardings, the run calibrates to the imported count. A run takes at most 5,000 counts, the imported ones first, and says how many typed stops it left out.

For each set it shows how many observations the run has, the share with a GEH under 5, the %RMSE and R² (the squared correlation of modelled and observed), and below it each count or stop, worst match first. GEH is meant for hourly flows, so the weekday figures are spread over `demand.calibration.geh_hours` hours first. When the project has observed mode shares or a mean car trip (from an AI agent's import), they are compared too. The report follows the scenario shown, as the rest of the Tables tab does.

## Using the results as the project's ridership

The riders of the full simulation the Tables tab reads (see [In a simulation](#in-a-simulation)) are the scenario's ridership instead of the Tables tab's formula estimate:

- the benefit tables' **Riders a weekday** and **Boardings a year**, per line, per mode and in total (the model's number is the medium value; low and high keep the formula's spread);
- the service table's **Riders a day** column;
- the fare revenue table, which spreads each line's trips over its stations with the model's boardings;
- the system test's passenger loads: each line the simulation has takes its riders on each section from it, with changes between lines and crowding ([Sim Lab](simulator.md#passenger-loads)).

If you change the timetable after the simulation, a line that now runs more or fewer departures a weekday keeps the simulation's ridership moved by the **frequency elasticity** (+0.5 by default, from Levinson and colleagues' Fundamentals of Transportation; Project preferences → All parameters → Benefits): twice the departures gives about 1.41 times the boardings (2 ^ 0.5). The benefit tables then say the ridership is adjusted for frequency, not a full demand run, and the appraisal moves the line's users' benefit and vehicle-km saved with it. Run the simulation again for the model's full result. Runs made before this was added are not adjusted.

Boardings you typed for a stop in the system test still come first.
