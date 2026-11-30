# Network tables

The **Tables** tab opens with three tables about what the project builds and runs. The cost tables follow below them ([Cost tables](cost-tables.md)), and the scenario comparison ends the tab. Like the cost tables, they read what is drawn in the project: the railway design and its service lines from the railway tool, and the street lines.

## Summary

Tiles for the whole project: the number of lines and modes, route length (railway and street lines), stations and stops, the fleet with spares and the vehicles in service at the peak, vehicle-km a year, peak capacity (places an hour in one direction, all lines), and the route length in tunnel and on bridges and viaducts. Below them, **Per mode** gives each mode's lines, route length, stations or stops, fleet and vehicle-km a year.

## Infrastructure quantities

- **Railway**, one column per mode and a total: route length and track length (route × tracks), double and single track, route length by construction type (the same types as the cost tables: street level, elevated guideway, viaduct, bridge, ramp, cut and cover tunnel, bored tunnel), stations by level, platform edges, switches and crossings, level crossings with streets and with footpaths or cycle paths, track in streets (own lane, in road traffic, pedestrian zone), lineside signals, and the steepest gradient with its track and the mode's limit. Rows that are zero for every mode are left out. The gradients come from the terrain heights (Copernicus GLO-30), which the tab loads under the track; if they do not load, the table says so.
- **Street lines**, one row per line: route length (one direction), stops, and the round trip's kilometres on main roads in bus lanes or busways and in road traffic, and level crossings.

## Service and fleet

One row per line, rail service lines first: length, stops, average stop spacing, trip time end to end with the stops, average speed (length over trip time), how often it runs (peak, and off peak for rail lines), service hours with the first and last departure, trips a day in both directions, fleet with spares and the vehicles at the peak, places per vehicle or train, and capacity an hour in one direction at the peak headway. Capacity is places an hour in one direction. Click a column heading to sort.

- Rail line lengths are straight between the stations the line calls at, as in the cost tables. Trip times, trips and trains come from publishing the lines' timetables on a weekday.
- Fleet and vehicle-km are the same numbers the cost tables use. Rail fleets count units: 4 trains of 2 coupled units are a fleet of 8.
- Street lines have no first and last departure and no catalogue vehicle yet, so their service hours (`cost.service_hours_per_day`) and places per vehicle (`mode.vehicle_capacity`) come from the assumption library and are marked "assumed".

## Compare scenarios

At the end of the tab, type a name and press **Save current design** to keep a copy of the railway design (with its service lines) and the street lines. Change the design, and the table compares the current design with every saved scenario side by side: lines, route and track length, stations and stops, tunnel and bridge length, fleet, vehicles at the peak, vehicle-km a year, peak capacity, and the medium construction and operating cost. Each scenario's figure shows its difference from the current design.

- Every scenario is measured with the project's current preferences, so the comparison shows the effect of the design alone.
- Costs here are in US dollars at the assumption library's price base, before the conversion to the project's country, so the scenarios compare on equal terms. The cost tables give the current design in the country's currency.
- A project keeps up to 20 scenarios. **Delete** under a scenario's name removes it. Viewers see the comparison but cannot save or delete.

## After a change to the railway

The tables are worked out from the railway as it was when they were last worked out, and those results are saved with the project and in its `.mslab` file. After you change the railway, the tab keeps showing the last results, with a notice that they are **out of date** and a **Recalculate** button; nothing is worked out again until you press it. The same notice shows in Costs, Timetables and Schematic, and Recalculate there works them all out again. Project preferences → **Saved project files** shows it next to the worked-out results too. The first time, nothing is worked out until you ask: the tab says **Not calculated yet** and shows a **Calculate** button. While the results are worked out (after Calculate or Recalculate), a progress bar shows the step that is running and how many steps are done, and from the second time on about how long is left, from how long the last calculation of this project took. **Cancel** stops the calculation and goes back to the last results. The same holds for the street lines, the cable car and ferry lines and the project preferences: after a change to one of them, the tabs keep the last results with the out of date notice until you press Recalculate. A preference you change inside the Tables tab itself applies at once; while preferences changed elsewhere wait for Recalculate, the fields in the tables cannot be changed. How the map looks does not count as a change. On the other tabs (the map, for example), a line at the bottom of the window says that the tables, costs, timetables and schematic are out of date once the project has changed, with the same **Recalculate** button. You can open other tabs while it calculates: the calculation goes on, the bar at the bottom of the window shows it, and says **Done** when it has finished. In Timetables, each kind of day shows as soon as it is ready. When the map data from OpenStreetMap is slow to arrive, the bar says that it is waiting for it.

The ground heights under the railway are saved with those results, so opening the tab again does not read them from the server once more; after a new elevation import they are read again.
