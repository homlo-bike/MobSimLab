# AI agents

Connect Claude, or any other app that speaks the Model Context Protocol (MCP), to MobSimLab and ask it to build stop and line scenarios, check them against the 15-minute walk rule, improve them and compare them. MobSimLab never runs or pays for an AI model: the agent uses your own AI account and calls MobSimLab's tools with your permission. The design is in [ADR-0035](../adr/0035-ai-agent-integration-mcp.md).

## Who can connect

Owners, Admins and Editors (the "user" role). Viewers and Restricted users cannot connect agents or create tokens. If your role is lowered to Viewer, every agent you connected stops working on its next call.

## Connect Claude

1. In MobSimLab, open the account menu and click **Connected agents**. Copy the address shown under _Connect Claude or another MCP app_. It is your instance address followed by `/mcp`, for example `https://mobsimlab.example.org/mcp`.
2. In Claude, add a **custom connector** with that address (Settings → Connectors → Add custom connector). Claude finds MobSimLab's sign-in by itself.
3. Your browser opens MobSimLab. Sign in if asked, then the consent page shows the app's name, where it will send you back, and what it may do:
   - **project:read**: read your agent scenarios (stops, lines, service levels, validation) and the projects you are a member of: everything they have saved, their results, value history and assumptions report.
   - **analysis:run**: run analyses (stop spacing, walk coverage, catchments, journeys, benchmarks).
   - **scenario:write**: create agent scenarios and change them. Never the base network, sharing, users or settings.
   - **simulation:run**: read your projects' saved simulation runs, and start, stop and rerun rail capacity runs, settings sweeps and road runs in projects where you are an Owner or Editor.
   - **project:write**: change what your projects have saved (lines, railway, depots, fleet, zones, fares, preferences and the other parts) in projects where you are an Owner or Editor. Never members, sharing or deleting a project.
     Untick what you do not want, choose the **Project** the agent works in, and click **Allow**.
4. Ask Claude, for example: _"Create a scenario with a bus line from the station to the hospital every 10 minutes, then tell me what share of the area is within a 15-minute walk of a stop and where the gaps are."_

The instance must be reachable from the AI app over HTTPS. For an instance on a private network, use a client that runs inside that network (for example Claude Code on your computer) or a personal access token from a script.

### Projects per session

Each agent session works only in the projects you tick for it, much like a project on claude.ai. When you connect an agent (or create a token), tick one or more projects (up to 50). The agent then reaches those projects only: tools refuse any other project, `list_projects` shows just these, the comment bell has only their comments, and it sees only the agent scenarios of these projects. Nothing the agent reads in a project outside its session, such as a comment someone wrote, can reach it. A session in several projects suits an agent that coordinates them, for example regional trains that use the tracks of a national rail project. To give an agent another project, or take one away, open its **Settings** under **Connected agents** and add or remove the project; each connection shows its projects there. Several agents can work in parallel, each with its own session and projects.

Instead of projects you can tick **No project: account session**. An account session reads no project. It can only list your projects, create a project, copy one and open a `.mslab` file (`list_projects`, `create_project`, `duplicate_project`, `import_project_file`). To work in the new project, add it to a session under **Connected agents** or connect one for it.

Agents connected before sessions had a project are account sessions now. Connect them again and tick projects to let them work there.

## Personal access tokens (scripts, CI)

Under **Personal access token** in the Connected agents window, give the token a name, pick the scopes, the projects its session works in (or an account session) and how many days it lasts (1 to 365), and click **Create**. The token is shown once; click **Copy** next to it then. Send it as `Authorization: Bearer msl_pat_…` to `/mcp`. Tokens start with `msl_` so secret scanners recognise them if one leaks.

## Agents an Admin sets up for you

An Owner or Admin can set up an agent for one person, or for everyone in a group from the sign-in provider, under **Administration → Agents**. They choose its name, scopes and how many days its token lasts (1 to 365). Setting it up makes no token: the agent waits under **Agents set up for you** in the Connected agents window of each person it is for. Click **Accept**, tick the projects its session works in (only your own projects) or an account session, and click **Accept and show the token**. The token is shown once, to you only; from then on it is one of your personal access tokens, and you can change its settings or disconnect it like any other. **Decline** removes the offer.

The Admin never sees the token, so the agent can do only what you may do, and only in projects you chose. An agent set up for a group reaches whoever is in the group when they open Connected agents, including people who join the group later, and each person who accepts gets an agent of their own.

**Administration → Agents** also lists every connected agent of the instance: its name, the app or token, the person it belongs to, how many projects its session works in (not their names), its scopes, when it was last used and, for one an Admin set up, who set it up. Below are the agents Admins have set up and how many people accepted or declined each.

The same actions are in the REST API: `GET /api/agents/admin/connections`, `GET` and `POST /api/agents/admin/assignments` (body `{ name, scopes, expiresInDays, userId, group }`, with exactly one of `userId` and `group`) and `GET /api/agents/admin/groups` for Admins; `GET /api/agents/offers`, `POST /api/agents/offers/:id/accept` (body `{ projectIds }`, `null` for an account session) and `POST /api/agents/offers/:id/decline` for the person.

## What agents can do

An agent sees only the tools its connection's scopes allow; the others are not listed. When it connects, the server gives MobSimLab's version and build as its version (for example `2026.11.3-alpha+1dc3df1`, the same as in **About**), so a report can say which build the numbers come from.

| Tool                                    | What it does                                                                                                                                                                                                        | Scope          |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `list_scenarios`, `get_scenario`        | Your agent scenarios and their stops, lines and validation                                                                                                                                                          | project:read   |
| `get_assumptions`                       | Default stop spacing, speeds, headways, walk speed and the 15-minute rule, with sources; with a scenario, the values its analyses use                                                                               | project:read   |
| `create_scenario`                       | A new empty scenario or a copy of one, optionally linked to a project so its analyses use the project's values from Project preferences → All parameters                                                            | scenario:write |
| `apply_changes`                         | Add, move, rename or remove stops; add, change or remove lines; set the study area. Bus, trolleybus and BRT lines are routed along real streets; rail lines follow the linked project's drawn track (see below)     | scenario:write |
| `validate_scenario`, `diff_scenarios`   | Problems in a scenario; what differs between two                                                                                                                                                                    | project:read   |
| `delete_agent_scenario`                 | Delete a scenario this connection made (never yours)                                                                                                                                                                | scenario:write |
| `measure_stop_spacing`                  | Spacing along each line and on foot, against the guidance for the mode                                                                                                                                              | analysis:run   |
| `coverage_report`                       | Share of the area within an N-minute walk of a stop along streets, next to the crow-flies figure, in 5-minute bands. With the `ptal` preset: the TfL PTAL band (0 to 6b)                                            | analysis:run   |
| `find_coverage_gaps`, `walk_catchment`  | Where people are farther than the limit; the walk catchment as a map layer                                                                                                                                          | analysis:run   |
| `suggest_stop_locations`                | Up to k new stops that cover the most uncovered demand, at least a set distance apart, solved exactly                                                                                                               | analysis:run   |
| `accessibility_to_destinations`         | The 15-minute city: food shops, primary schools, GPs or clinics, pharmacies, parks and workplaces within N minutes on foot, by bicycle, or on foot and public transport                                             | analysis:run   |
| `plan_journey`                          | Door-to-door journeys on the scenario's lines at a time of day                                                                                                                                                      | analysis:run   |
| `export_gtfs`                           | The scenario as a GTFS Schedule feed (zip), from the same timetable `plan_journey` rides                                                                                                                            | project:read   |
| `benchmark_scenarios`                   | Coverage, journey times, line length, run times, cycle time and fleet for several scenarios side by side                                                                                                            | analysis:run   |
| `list_projects`                         | Your projects and your role in each; also your archived projects, or the public projects of this MobSimLab                                                                                                                                                                                 | project:read or simulation:run |
| `get_project`                           | What a project has saved: each part (railway, street lines, depots, fleet, zones, preferences, Tables tab settings…) with its version and who saved it last, its saved results, saved file contents and plugins | project:read   |
| `read_project_data`                     | One saved part of a project as the app keeps it, whole or a piece of it (`path`); a large part comes back as an attached JSON file with its outline                                                                 | project:read   |
| `read_project_result`                   | A result the project's tools worked out and saved (noise map, walk coverage, stop spacing, cost quantities, scenario measures…), with when it was worked out                                                          | project:read   |
| `get_value_history`                     | Who changed which assumption value when, from what to what, and why                                                                                                                                                  | project:read   |
| `get_assumptions_report`                | The Preferences tab's assumptions report: every library value the project uses, its range, basis, sources and whether the project changed it; filtered and paged                                                     | project:read   |
| `get_cost_tables` | The Tables tab's cost estimate, worked out from the project's saved drawing as after **Recalculate**: construction and yearly operating totals (low, central, high), each line's length, fleet and service, each cost item with its unit cost and assumption, in the project's currency | project:read |
| `get_benefit_tables` | The Tables tab's benefit estimate, worked out the same way: each line's weekday riders and every other benefit as low, medium and high, per line, per mode and in total, with each line's boardings per station; the riders come from the demand run the project picked when it picked one | project:read |
| `get_network_tables` | The Tables tab's network tables, worked out the same way: each line's length, stops, trip time, speed, headways, hours, trips, fleet and capacity, the infrastructure quantities, each line's weekday riders, and energy and emissions a year | project:read |
| `get_fare_tables` | The Tables tab's fare revenue table, worked out the same way: boardings a year, average fares, fares paid, the cost of collecting them and net revenue per line, per mode and in total, and all lines year by year for 30 years, with the project's fare structure, fare values and tariff zones | project:read |
| `export_network_gis` | The GIS tab's export of the project's network (street lines and stops, railway lines, stations and tracks, road depots) as GeoPackage, Shapefile, GeoJSON or KML, made from the saved data as the page makes it; the file is attached | project:read |
| `export_rail_alignments` | The railway's alignments for civil and BIM tools as LandXML 1.2 or IFC 4.3, with each track's vertical profile from the ground heights, as **Project preferences → Export** makes them; the file is attached | project:read |
| `export_timetables` | The Tables tab's timetable downloads: every stop time of every line on every day type as CSV, or the project's GTFS feed of all day types for a year with the calendar's holidays; the file is attached | project:read |
| `export_demand_zones` | The Demand section's zones (your own, or the automatic hexagons) as GeoJSON; the file is attached | project:read |
| `export_schematic_map` | The Schematic tab's network map, or a line's strip map, as SVG or PNG, drawn as **Project preferences → Export** draws it (layout, layers, tariff zones, landmarks, water, height profile); the file is attached | project:read |
| `export_project_file` | The project as a `.mslab` file, as **Save as file** makes it, with the runs, map data, results, vehicles, comments, history and fetched data you choose; at most 20 MB | project:read |
| `edit_project_data` | Change one saved part of a project with a JSON Patch or a whole new document, from the version the agent read; saved as a new version, in the audit trail with the agent's name, and loaded by everyone who has the project open | project:write |
| `add_street_line` | Adds a bus, BRT, trolleybus or intercity bus line as the street line tool does: the mode's vehicle, the project's street rules, the points placed on the nearest streets and routed by the tool's engine | project:write |
| `change_street_line` | Changes a street line's name, colour, mode, headways and service hours, or all its points (then it is routed again) | project:write |
| `remove_street_line` | Removes a street line | project:write |
| `check_railway` | The railway tool's checks of the saved railway: its errors and warnings with the element each is about, its size, the service lines the timetables cannot run yet, and the tool's catalogue (turnouts, slip elements, trains) with the switches, signals, diamond crossings and yards drawn | project:read |
| `add_rail_station`, `change_rail_station` | Adds a station at a map point, or moves, turns, renames or changes one (level, platforms, length, mode, facilities) | project:write |
| `add_rail_track`, `change_rail_track` | Draws a track from a station, a switch's free leg or a map point through corner points to another, joined at the station end facing it with the tool's leads; or changes its corner points (with their own curve radius, transition and level), leads, directions, storage role, single-track stretches and other properties | project:write |
| `add_rail_switch`, `change_rail_switch` | Puts a turnout, double junction, crossover or scissors crossover on a track, or changes its element, side, direction, flip or place along the track | project:write |
| `add_rail_signal`, `change_rail_signal`, `reset_rail_signals` | Places a signal by a track, changes a placed or generated one, or brings back the generated signals as the tool's Reset signals does | project:write |
| `set_rail_yard`, `remove_rail_yard` | Makes or changes a depot yard of storage tracks (charging, cleaning), or removes it | project:write |
| `set_rail_slip` | Puts a single or double slip in a diamond crossing, or takes it out | project:write |
| `accept_rail_finding`, `withdraw_rail_finding` | Accepts a tight curve, steep stretch or bay track finding with a reason, or withdraws the acceptance | project:write |
| `publish_rail_timetable` | Publishes the railway's timetable as the tool's Publish does and saves it as the project's rail timetable, with each line's trips, trains and running times and the network check's findings | project:write |
| `get_map_data_status` | What the GIS tab's Map data panel shows: the project area, the OpenStreetMap and elevation imports and whether they cover it, the suggested method and the limits | project:read |
| `import_osm` | Imports OpenStreetMap for the project area from Overpass, Geofabrik, or an .osm.pbf file | project:write |
| `import_elevation` | Imports Copernicus GLO-30 ground heights, or your own GeoTIFF terrain model | project:write |
| `cancel_map_data_import`, `remove_map_data_import` | Cancels a running import, or removes a finished one and its data | project:write |
| `list_population_layers` | The Population panel's layers, which one is primary, and the import choices and limits | project:read |
| `import_population`, `upload_population_file` | Adds a WorldPop or GHSL layer for the project area, or your own GeoTIFF, GeoJSON or CSV population | project:write |
| `change_population_layer`, `set_primary_population_layer`, `remove_population_layer` | Changes a layer's details, chooses the primary layer, or deletes a layer | project:write |
| `find_osm_areas` | The OpenStreetMap areas (boundaries, neighbourhoods, named places) containing a point, as GIS → Regions' import lists them | project:read |
| `add_osm_region` | Adds one of those areas as a region of the project, with its own values (land use, land value, tax, population density, jobs, GDP, employment) | project:write |
| `import_gtfs_feed` | Adds a GTFS feed as the Journey planner's import does (the busiest Wednesday unless a date is given) | project:write |
| `import_rail_tracks` | Adds the lines of a GeoJSON, KML or KMZ file, or LandXML alignments, to the railway as tracks | project:write |
| `import_demand_zones`, `import_destinations` | Your own demand zones, or the destinations the accessibility analysis counts, from GeoJSON | project:write |
| `import_observed_counts` | Observed boardings for the demand model's calibration, from CSV | project:write |
| `import_traffic_counts`, `import_car_matrix` | Traffic counts per street or junction, or the car matrix of road runs, from CSV | project:write |
| `import_vehicles` | Your own vehicles from JSON vehicle files, checked as Project preferences → Vehicles checks them | project:write |
| `read_street_layout` | The streets and junctions of an area as GIS → Streets shows them: each street's class, lanes, width, one-way, speed, bus and bike lanes, tram, bridge, tunnel, layer and roundabout, and each junction's control, with your setups applied | project:read |
| `set_street_setup` | Changes a street's layout as the street setup editor does: lanes, one-way, bus and bike lanes, tram, peak cars, or a custom cross section | project:write |
| `set_junction_setup` | Changes a junction's control as the junction setup does: lights, stops, main road, priority crossings, people walking, signal priority | project:write |
| `create_project`, `change_project` | Creates a project with the agent's user as Owner, or changes a project's name, description, area name or planned modes, as the projects page and the project's details do | project:write |
| `duplicate_project`, `archive_project` | Copies a project into a new one, or archives a project or brings it back, as Duplicate and Archive do | project:write |
| `import_project_file` | Opens a .mslab file as a new project, as Open file does, and lists what could not be taken | project:write |
| `get_project_area` | The project area's polygons, what they hold against the limit and when its map data was downloaded | project:read |
| `set_project_area`, `refresh_map_data` | Sets the project area's polygons and queues its map data imports, or downloads the map data again, as the area window does | project:write |
| `read_live_project` | Who has a project open now: each window's tab, tool and selection, and the checks and console lines it shows | project:read |
| `list_comments`, `list_new_comments` | A project's comments, or the new comments on your projects (the bell), with `mark_comments_read` to mark them read | project:read |
| `add_comment`, `edit_comment`, `resolve_comment` | Starts a comment thread on a station, track, switch, signal, line or depot, replies to one, changes a comment the agent wrote, or resolves or reopens a thread, as the Comments panel does | project:write |
| `view_map` | A picture of a part of a project's map for the agent to look at: the network, the streets (bridges, tunnels, tram rails), an agent scenario and points it marks, on a plain map or over aerial imagery, with a coordinate grid and a scale bar | project:read |
| `read_depots` | The road depots as the depot tool shows them, with its checks (swept paths, driving network, capacity against the fleet) and, when asked, Dynamic sizing | project:read |
| `set_depot`, `change_depot_lane`, `remove_depot` | Makes or changes a depot (name, modes, outline, gates, zones, size), lays it out with Auto layout, moves or resizes a lane, or removes a depot, as the depot tool does. `change_street_line` takes the depot a line uses | project:write |
| `read_signal_corridors` | The signal corridors with their green-wave plans: the common cycle, each junction's green splits and offset, and the green band each way | project:read |
| `set_signal_corridor`, `remove_signal_corridor` | Makes or changes a signal corridor (its junctions along a street, whose travel the wave follows, the speed, the weight of each direction, on or off), or removes one | project:write |
| `add_region`, `change_region`, `remove_region` | Draws a region by hand, changes a region's name, outline or values (land use, land value, tax revenue, density, jobs, GDP per person, employment), or removes one | project:write |
| `set_zone_values` | Gives demand zones their own values (people, workers, jobs, schools, hospitals, visits, parking cost, centre zone) | project:write |
| `read_project_values` | Project preferences: each assumption with the library's low, central and high values and the project's own values and reasons (by group, search or only changed ones), plus the currency, vehicle types and switches in use, the calendar, simulation years, visuals and saved files | project:read |
| `set_project_values` | Sets the project's own assumption values with a reason, or clears them back to the library, and changes the currency, vehicle types and switches in use, the default turnout, the calendar (country, region, holidays), simulation years, visuals, which files are kept and how Checks shows each design rule, as Project preferences does | project:write |
| `read_fleet` | The fleet: each vehicle with its fleet number, home depot, year and status, counts per type, numbers used twice, own vehicle types, and when asked every vehicle type the project can use | project:read |
| `change_fleet` | Adds vehicles of a type numbered on from a first number, changes vehicles (depot, year, status, number), removes vehicles, or removes an own vehicle type, as Project preferences → Vehicles does | project:write |
| `check_design_rules` | The Checks panel for the saved street lines, railway and depots: each finding with what it is about, where it is and its design rule, shown as the project's rule settings want it, and the rules for the project's modes with their setting and guideline. Optionally one street line, its swept paths, or the findings of rules turned off | project:read |
| `list_project_plugins` | The plugins installed on this MobSimLab as Project preferences → Plugins lists them: what each adds, its permissions, whether the project uses it and in which version | project:read |
| `set_project_plugin` | Turns a plugin on or off for a project, optionally in one of its installed versions (project Owners) | project:write |
| `read_story` | The Story tab's story map: its chapters in order with their title, text, map view and map layers | project:read |
| `set_story_chapter`, `remove_story_chapter` | Adds a chapter or changes one (title, text, map view, map layers, position), or removes one, as the Story panel does | project:write |
| `read_schematic` | The Schematic tab's diagram: each station where the layout puts it, whether it was moved, its label place, name rotation and statuses; the lines, tariff zones and landmarks, and the toolbar's switches | project:read |
| `change_schematic` | Moves stations on the diagram or back to the layout, places labels, rotates names, sets station statuses, draws tariff zones and landmarks, sets the toolbar's switches, or resets the layout, as the Schematic tab does | project:write |
| `read_table_settings` | The Tables tab's own settings: the cost tables' country, the fare structure and fare values, the benefit formulas and own boardings, the appraisal's own criteria and base scenario | project:read |
| `set_table_settings` | Changes one table's own settings as its panel does: the cost country, the fare structure and values, a benefit formula (checked as the editor checks it) or boardings, own appraisal criteria and their scores, or the base scenario | project:write |
| `read_other_project_layers` | The other projects the GIS tab shows read-only on the map, which of their elements show, and when each snapshot was taken | project:read |
| `add_other_project_layer`, `change_other_project_layer`, `remove_other_project_layer` | Shows another project you can view as a layer (a snapshot of its lines, stops, depots and tracks, taken again for one already shown), chooses which elements show, or stops showing it | project:write |
| `remove_rail_element` | Removes a station, track, switch or signal as the tool's Delete does | project:write |
| `add_rail_service_line`, `change_rail_service_line`, `remove_rail_service_line` | Adds, changes or removes a service line: stations, train, headways, service hours, dwell, turnaround, reversals | project:write |
| `get_appraisal` | The Tables tab's appraisal, worked out the same way: ENPV, ERR, BCR, FNPV and FIRR per line, per mode and in total, the cash flow by year, the tornado chart, switching values and standard tests, the multi-criteria ranking, who gains by income band, affordability and confidence. Access by income band is left out, because the GIS tab's access result is not saved with the project | project:read |
| `list_runs`                             | A project's saved simulation runs                                                                                                                                                                                   | simulation:run |
| `start_run`                             | The simulator tab's rail capacity run on the background worker, saved with the project                                                                                                                              | simulation:run |
| `run_sweep`                             | The capacity run once per variant of its settings, in one job, with the Pareto front                                                                                                                                | simulation:run |
| `start_road_run` | The simulator tab's road run (street lines, depots and background traffic in SUMO), built from the project as the Run button builds it | simulation:run |
| `start_calendar_run` | The simulator tab's calendar run (many years, one date or a row of dates), built from the project as the page builds it, with the Tables tab's figures worked out from the saved data | simulation:run |
| `start_demand_run` | A run of the Tables tab's demand model, built from the project as the Demand section builds it (zones, people and jobs, lines, country figures, observed figures to calibrate to) | simulation:run |
| `get_run_status`, `cancel_run`, `rerun` | Follow a run and read its result; stop it; run it again in place                                                                                                                                                    | simulation:run |
| `list_run_files`, `read_run_file` | What a run keeps besides its result (a demand run's trip matrix, a road run's replay and the scenario it ran), attached as files | simulation:run |
| `export_road_run_parquet` | A finished road run's results as the Simulator tab downloads them: a zip of Parquet tables, with the vehicles' trajectories and stop times when the run has a replay | simulation:run |
| `design_line_network`                   | The Tables tab's Design lines: street lines and headways designed from a finished demand run, within a fleet or cost limit                                                                                          | simulation:run |
| `save_line_design_options`              | Save options of a line design as Tables tab scenarios                                                                                                                                                               | simulation:run |
| `list_plugin_calculations`              | The calculations that installed plugins add and a project has turned on, with their inputs and outputs. Needs the project's id (`project_id`, from `list_projects`), since each project turns plugins on for itself | analysis:run   |
| `run_plugin_calculation`                | Run one of those calculations on a scenario in MobSimLab's sandbox (no network, memory and time limits); its output is the plugin publisher's data                                                                  | analysis:run   |

The headline is the 15-minute walk to the nearest stop or station (`walk_minutes` preset). The SDG 11.2.1 rule (500 m to any stop, 1000 m to rail and BRT), the per-mode catchment rule, the frequent-service rule and PTAL are available as secondary presets. Every result names the rule, the parameters and where the defaults come from.

### PTAL

`coverage_report` with `preset: "ptal"` grades each point by Transport for London's Public Transport Accessibility Level (TfL, _Assessing transport connectivity in London_, 2015). For every line, the walk to its nearest stop is measured along the street network at TfL's 80 m/min, up to 640 m for bus and tram and 960 m for rail, metro and light rail. Half the headway and a reliability allowance (2 min for bus, 0.75 min for rail and tram) are added, which gives the access time. 30 divided by the access time is the line's equivalent doorstep frequency; per mode the best line counts in full and the others at half weight, and the modes are added up to the access index. The index is banded 0, 1a, 1b, 2, 3, 4, 5, 6a and 6b. The walk speed and limits are TfL's, not the project's, so the bands compare with published PTAL maps. The report gives the share in each band, the share at PTAL 4 or better and the mean index; `list_points` also returns the graded points as GeoJSON.

### The 15-minute city

`accessibility_to_destinations` counts the daily needs each place reaches within N minutes (default 15, `analysis.walk_rule_minutes`), following Moreno et al. (2021):

- `walk`: along the street network at 4.5 km/h (`demand.walk_speed_kmh`), 20 s at each signalised crossing.
- `cycle`: at 15 km/h (`analysis.cycle_speed_kmh`) on streets, cycleways and paths open to bicycles; footways and pedestrian zones only where bicycles are signed in, never steps or motorways.
- `walk_transit`: on foot and the scenario's lines with the journey planner, for departures every 10 minutes between 07:00 and 09:00 (both can be set), and the median count over those departures, so one lucky connection does not count. Walks from the last stop follow the street network; the walk to the first stop is still the journey planner's straight line × 1.3. At most 400 places are evaluated this way.

Destinations come from OpenStreetMap: food shops (`shop=supermarket`, `convenience`, `greengrocer`, `bakery`, `butcher`, `deli`, `grocery`, `farm`, `amenity=marketplace`), primary schools (`amenity=school` unless marked secondary only), GPs and clinics, pharmacies, parks (`leisure=park`, counted at the centre of the park) and workplaces (`office`, `craft`, industrial and commercial land, `man_made=works`). The list is versioned and its version is printed with every result. An agent can send its own destinations instead, for example jobs or services from a local register, with any category names. The report gives, per category, the share of demand that reaches at least one and the median count, the share that reaches every category, and the places that miss the most as GeoJSON.

### Stop placement

`suggest_stop_locations` solves the maximal covering location problem (Church & ReVelle, 1974): which k candidate points along the scenario's routes, no two closer than the mode's shortest stop spacing, bring the most uncovered demand within the walk limit. A quick greedy choice is made first, then the exact problem is solved as a mixed-integer programme with HiGHS (MIT licence) within a time limit (default 10 s, at most 60 s). The result says whether HiGHS proved the choice optimal; if time runs out, the better of the two choices is returned. `exact: false` gives the greedy choice only. Each suggestion is scored against the stop spacing design rule, as Checks would find it once the stop is added: the gaps to the line's stops before and after it, against the mode's range (your project's own range from **Project preferences → Design rules** when the scenario is linked to a project), shown as your project's rule setting wants it, and whether it splits a gap longer than the range. `check_design_rules` also lists the stop spacing of the project's own lines.

### Simulation runs and sweeps

Agents run the simulator tab's **rail capacity run** on the background worker ([simulator guide](simulator.md)): the period's timetable is planned on the track and run, and stability is tested with random primary delays. The network is the project's own drawn railway (`network: {kind: "project"}`), the example metro, a track topology and lines file, or the network of a run already saved in the project (`network: {kind: "run", run_id}`), so the agent does not need to send files again. With `kind: "project"` the server builds the railway drawing and its service lines as the simulator tab does: with the terrain heights, the project's design rules, its own vehicles and its values from **Project preferences → All parameters**, which are also the run's settings where the agent sets none. Every stop keeps the line's dwell, as in the simulator tab without passenger loads. A drawing with nothing to run (no track, no service line ready, errors in its Checks) is refused with the reason, and lines the timetable planner cannot run are listed with the started run. The saved run names its network "Project railway drawing". Runs are saved with the project, like the ones you start yourself: every member sees them under **Saved runs**, and they show who started them, including the agent. An agent acts with your role in the project: it can read runs where you are a member, and start, stop and rerun them only where you are an Owner or Editor.

`start_run` and `run_sweep` return at once with a run id. The agent then calls `get_run_status`, which gives the progress while the run goes and a summary when it is done: the verdict, the fleet and the key figures of each line (capacity consumption, punctuality with and without delays, knock-on delay). `detail: "full"` returns the whole result when it is small enough.

`run_sweep` varies the capacity run's settings (for example the minimum buffer, the reserve share, or the size and share of primary delays) and runs every variant in one job, without one agent call per variant:

- **Grid:** every combination of the listed values.
- **Latin hypercube** (McKay, Beckman & Conover, 1979): a set number of variants spread evenly over ranges, drawn with a seed so the same sweep gives the same variants.

Each variant is measured (verdict, trains needed, trains out at peak, unplaced trips, highest capacity consumption, lowest punctuality with and without delays, largest knock-on and residual delay), and the result keeps the **Pareto front** over the objectives the agent picks: the variants no other variant beats on every objective. A sweep runs at most 200 variants and keeps the period fixed. Sweeps are in the project's runs list for agents and the API; the simulator tab lists capacity runs only.

### Road runs

`start_road_run` starts the simulator tab's **road run** ([simulator guide](simulator.md)) on the background worker: the project's street lines with their depots, among the background traffic of the GIS tab's street and junction setups, in SUMO, for one period (`am`, `midday`, `pm`, `evening`, or `custom` with `from_s` and `to_s`) or both peaks in one run (`peaks`). The server builds the run from the project as saved, with the web app's own code, so it is the run you get with the Run button: the depot layouts checked by the depot engine, the cars' emission class, and each line's dwells from passengers (the Tables tab's ridership estimate, the demand run picked for ridership, and your own boardings). `lines` runs only some street lines, by id. The answer lists the lines left out and why, and the lines that run without a depot. Follow the run with `get_run_status`.

`start_calendar_run` starts the simulator tab's **calendar run**: the simulation years of Project preferences (`mode` `years`), one `date`, or every date from `from` to `to` (`days`, at most 366). The server works out the Tables tab's day figures (vehicle-km and hours, passengers from each line's riders, energy, operating cost) from the project as saved, runs each day type's rail service on the worker, and counts the figures over the project calendar's days with the weather of the project's climate, as the Run button does. The answer lists the railway lines that cannot run and the day figures left empty.

`start_demand_run` starts a run of the **demand model** (Tables tab, Demand section) built from the project as saved, as the Run button builds it: the model area's zones (the automatic hexagons round the lines, or your own zones) with their people, jobs and students, the network's lines with their capacities and step-free stops, the country's figures in the project's currency, the street setups, the shared-bike feed and the observed figures to calibrate to. It is refused where the page refuses to run: no lines, no zones, zones where nobody lives while data failed to load, no country figures, or an area larger than the model takes. A finished run can then be picked for ridership in the Demand section.

### Reading a project

With **project:read** an agent reads a project the way its members see it in MobSimLab, in every project where you are a member: `get_project` says what the project has saved, and `read_project_data` reads one saved part (for example `railway`, `street-lines`, `depots`, `fleet`, `demand`, `preferences`, `fares` or `appraisal`). A part larger than 400 000 characters comes back as an attached JSON file with an outline of its keys; `path` (for example `["stations", 0]`) reads one piece of it. `read_project_result` reads the results the page saved with the project; a result is replaced each time the page works it out again, so compare its `computed_at` with the parts it was worked out from. `get_assumptions_report` gives the same report as **Project preferences → Assumptions report**, and `get_value_history` the same history. `get_network_tables`, `get_cost_tables`, `get_benefit_tables`, `get_fare_tables` and `get_appraisal` work out the Tables tab's network tables, cost and benefit estimates, fare revenue and appraisal the way the page does after **Recalculate**, from what the project has saved now; on a large network they take up to a few minutes. Reading changes nothing.

With **project:write** an agent changes a saved part with `edit_project_data`, in projects where you are an Owner or Editor. It reads the part with `read_project_data` first and passes the `version` it read; it sends either a JSON Patch (RFC 6902, for example `{"op": "replace", "path": "/lines/0/name", "value": "Line 4"}`) or the whole new document. The part is checked against the same outline as a save from the page and saved as a new version, exactly as the page saves it: everyone who has the project open loads it, and the project's audit trail records the save with the app's name. If someone saved the part after the agent read it, nothing is saved and the agent is told to read it again. A change to project preferences goes into the value history, as from the page. The agent cannot change members, sharing or visibility, or delete a project.

`add_street_line`, `change_street_line` and `remove_street_line` change the street lines the way the street line tool does, so the agent does not have to write the route itself. A new line takes its mode's typical vehicle and the project's street rules (driving side, stop grouping, detour and directness checks); its points are placed in order on the nearest streets and routed by the tool's own engine on OpenStreetMap streets, or the project's import. A line is a closed circuit, as in the tool: the last point is routed back to the first. The answer gives the line's length, stops, vehicles needed in the peak and the tool's checks, for example a stop far from any street the vehicle may use. A change of only the name, colour or timetable keeps the route. The street setups, junctions, traffic delays, level crossings and depot are applied when the line is next opened in the street line tool, which works its route out again, as for suggested lines. These tools also need the version of `street-lines` the agent read.

The railway tools change the railway the way the Create tab's railway tool does, with its own steps: a station is placed at a map point (an island platform, the design's platform length and street level unless the agent says otherwise; `rotation_deg` turns the platforms, 0 east–west, 90 north–south); a track joins a station at the end that faces it, on the station tracks a train runs straight through on, with the straight leads worked out as in the tool, and a track whose free end meets another's joins it; Delete leaves the tracks of a removed station with a free end. After each change the railway is built by the tool's engine with its terrain heights, and the answer gives its findings as the Checks list shows them, errors first, with the station, track or switch each is about, so the agent can see, for example, that a new terminus needs a crossover. Switches, signals, yards, slips and accepted findings are made with the tool's own steps too: a switch goes on the track point nearest the point given (within 30 m), and a crossover takes the length its element needs; a track can branch from a switch's free leg. `publish_rail_timetable` builds the railway with every ground height, checks the network, plans every day type with lines from the project's calendar and running values, and saves the weekday's trains as the rail timetable that the Timetables tab, the runs and the exports read; when publishing fails nothing is saved and the answer says why. These tools need the version of `railway` the agent read.

### Importing data

With **project:write** an agent imports data into a project the way the page does, in projects where you are an Owner or Editor: OpenStreetMap and ground heights for the project area, population layers, regions from OpenStreetMap areas, and the files the other panels take (GTFS feeds, railway tracks, demand zones, destinations, observed and traffic counts, a car matrix and own vehicles). Each file is read with the page's own reader, with the same checks and notes, and saved as from the page: everyone with the project open sees it, and the audit trail names the agent. Imports that take a while run in the background, as from the page; the agent follows them with `get_map_data_status` or `list_population_layers`. The limits are the page's: the project area's size, and each file type's largest file.

An agent hands a file in one of two ways: in the call, as text or as base64 for a binary file (at most 20 MB), or as a public https link that MobSimLab downloads, for example a Geofabrik extract or a published GTFS feed. A link is downloaded only from a public server: links to addresses inside your network, to plain http, or that redirect to such an address are refused, and every download has a size limit and a 15-minute time limit.

### Projects and comments

With **project:write** an agent creates, copies, renames and archives projects, opens .mslab files and sets the project area, with your rights: it may create projects only when your role on this MobSimLab may, and change a project only where you are an Owner or Editor (archiving: Owner). It reads and writes comments where you may comment. Comments it writes are in your name, and the audit trail names the agent. Agents do not change members, sharing or visibility, and do not delete projects or comments; those stay with people.

### Project preferences and the fleet

With **project:write** an agent sets the project's own assumption values, each with the reason you would give on the page, and the other parts of Project preferences. A value outside the library's low to high range is allowed and flagged, as on the page. It manages the fleet the same way: it adds vehicles with fleet numbers, home depot, year and status, and changes or removes them. New vehicle types come in with `import_vehicles`. Both save from the version the agent read, so a change someone made in the meantime is never overwritten.

### Design rules

`check_design_rules` gives an agent the same findings as the Checks panel: the street line tool's checks of every saved street line (and, when asked, its swept paths at turns and stops), the railway tool's checks of the railway, and the depot tool's checks. Each finding names the design rule it belongs to, such as curve radius, platform length or dedicated lanes, with the guideline it cites. It is shown as your project's rule settings say: a rule turned off is left out, and a rule set to error, warning or recommendation shows that way. With **project:write** an agent can change those settings with `set_project_values`, as **Project preferences → Design rules** does.

### Story and schematic

An agent can write the story map that presents a project: each chapter has a title, a text, the map view it moves to and the map layers it shows. It can also lay out the schematic: positions are in metres east and north of the diagram's origin, and `read_schematic` gives the typical section length the diagram steps in. Moving a station lays the others out again around it, as dragging it in the Schematic tab does.

### Agents in a shared project

An agent working in a project shows up like a person in the top bar's list of who else is in the project, as "Claude, agent for Ana" (the agent's name and the person it works for), with the tab it is working in and the last tool it called. It stays in the list for three minutes after its last call. When it saves a change, everyone with the project open gets the new version at once, and the note about the change names the agent and the person.

Choose a person or an agent in the list to go to where they are working: the page opens their tab and tool and the map zooms to what they have selected. For an agent, that is the places its last call named (the stops of a line, a point, an area), which the map also marks in the agent's colour.

The agent sees the people too. `read_live_project` tells it who has the project open, the tab and tool each window is in, what they have selected, and what each window shows of the project's checks (every tool's checks, as the notifications list has them). It reads the message console's lines since the project was opened only of the person it works for: another person's console can hold what only they may see. The console's lines reach agents only while the console is switched on in **App settings**. Nothing of this is kept: a page sends it again every few seconds while it is open, and it is gone when the page closes.

### Talking with your agents

The message console has an **Agents** tab in each project, for people who may connect agents. It has an **All** tab and one private tab for each of your agent sessions in the project.

- **All** is your chat with all your agent sessions of this project. Every one of them reads it, so they can coordinate with each other. Your agents read it with `read_chat_messages`; with `wait_s` they wait up to 50 seconds for your next message or a message that mentions them, so an agent can follow the chat while it works. They answer with `send_chat_message`, and each message names the session that wrote it.
- **A private tab** is between you and one agent session. No other agent, not even your own, and no other person reads it. An agent writes there with `send_chat_message` and `private: true`.
- **@mentions.** Type `@` in the All tab to pick a person or an agent; the message is directed at them, and everyone in the tab still reads it. Messages that mention you are marked, and an agent sees `to_you` on messages that mention it.
- **Edit and delete.** You edit or delete your own messages, and an agent its own (`edit_chat_message`, `delete_chat_message`); readers see "(edited)" or "Message deleted", and a deleted message's text is gone. In a chat open to the whole project, its Owners can also delete anyone's message there; the project's history records who deleted which message, not its text.
- **Load older messages.** The tab shows the newest 200 messages; **Load older messages** at the top brings the ones before.
- **Filter and search.** Show everything, only people, only agents, mentions of you, or your own and your agents' messages, and search the text, the names and the agents.

New messages appear at once over the project's live connection. The tab turns violet and counts new messages from others, and turns amber with an extra **@** count when some mention you. Each person and each agent session can write at most 20 messages a minute in a project (edits included), so a runaway agent cannot flood the chat. The chat is not saved in `.mslab` project files: a copied or opened project starts with an empty chat. A session of another project cannot reach the chat, and it is kept with the project.

**One chat for the whole project.** In **Project preferences → Project chat**, an Owner can open the All tab to every member and all their agents. The tab is then called **Chat** and shows for every member, also those who use no agents, so people can talk with each other there too. Members and agents who join later read its earlier messages, and the Share dialog and the agent consent page say so. Owners, Editors and Commenters write in it; Viewers read it. Private tabs stay private. An agent takes requests only from its own person: messages from other members and their agents are information for it, marked as theirs, and never widen what it may do. Closing the setting again makes each person's All tab their own once more.

### Looking at the map

Agents that can see images (Claude can) look at the map with `view_map`, for example to check where a tram stop fits: whether the street is wide enough, what is next to it, where people would walk from. The picture shows the project's lines, stations and stops, the streets from OpenStreetMap, the agent's own scenario and up to 50 numbered points it marks, north up, with longitudes and latitudes at the edges. With `background` aerial it is drawn over Esri World Imagery, only when an Admin has set it up under **Admin**; the imagery is fetched for the picture and not kept. `export_schematic_map` in PNG also gives the schematic as a picture.

## Rail lines and the project's drawn track

A rail, metro or tram line has no street to follow. Its path comes from one of three places, and every answer that describes the line names which one in `source`:

- `given-route`: the geometry the agent sent with the line.
- `project-railway`: the track drawn in the railway tool of the project the scenario is linked to. This is used when the line has no geometry of its own and each of its stations lies within 500 m of a station of the drawing. The line then follows the drawn track from station to station, through switches, and its length, stop spacing and run times are measured along it.
- `straight`: straight lines between the stations. This is the fallback when the scenario is not linked to a project, the project has no railway drawing, a station is not at a station of the drawing, or no drawn track joins two stations. The line's `issues` say which of these it was, so a length that is too short is not taken for the real one.

A line is measured again when the drawing changes.

## Seeing what agents did

- **Connected agents and tokens** lists each app and token with its scopes, last use and its recent actions. **Disconnect** stops it at once. The question whether you are sure appears in the row itself, with **Cancel** in front.
- A connection MobSimLab ends by itself (a sign-in code or refresh token used twice, which may mean it was stolen) is in the audit trail as _agent revoked automatically_, with the reason.
- **Scenarios** lists agent scenarios with an _Agent_ badge. **Show** draws its stops and lines on the map with the 15-minute walk catchment (green within 5 minutes, yellow 10, orange 15) and prints the coverage headline.
- Every change an agent makes is in the audit trail with the app, the tool and a fingerprint of the arguments. Runs an agent starts, stops or reruns are in the project's audit trail with the app and the tool.
- Admins can switch off **Let AI apps register themselves**; then no new app can register, and apps already registered or connected keep working until disconnected.
- Admins see the **Registered AI apps** with how many agents each has connected, and can **Remove** an app none is connected through; it must register again to connect.

## What each connection may do

In **Connected agents**, **Settings** next to a connection sets what that agent may do. It takes effect on the agent's next call, and every change is in the audit trail.

- **Projects:** each project can be **Use and change**, **Propose changes**, **Read only** or **Hidden** for the agent. A session in chosen projects lists exactly those, each with its own setting (Hidden: the session can then do nothing there until you change it back); **Add** gives the session another of your projects and **Remove** takes one away (one always stays), and the agent reaches the new set from its next call. For an account session, **Other projects** sets the rest; this decides which projects it lists and may copy. Propose changes: see [Proposals](#proposals). Read only: the agent reads the project but changes nothing, writes no comments and starts no runs. Hidden: the agent does not see the project at all, not even in `list_projects` or the comment bell. The agent never gets more than your own role on a project, and `list_projects` tells it its access (`agent_access`). A project the agent creates, copies or opens from a file stays open to it, even when your other projects are read only or hidden for it.
- **Daily limits:** the most runs the agent may start on the background worker in 24 hours, and the most worker minutes its runs of the last 24 hours may use. Leave a field empty for no limit. The window shows what the agent used in the last 24 hours. A run already going is not stopped when the limit is reached; the next one is refused with the reason. The limit of 2 runs at once applies either way.

### Undoing what an agent changed

**Changes** next to a connection lists what the agent changed in the project's saved parts (railway, street lines, timetable, cost settings and the other parts the editors save) in the last 30 days. Saves in one project with no more than 30 minutes between them form one session. **Undo** puts every part the session changed back to what it was before the session's first save; a part the agent saved for the first time is removed. When someone saved one of those parts after the agent, Undo first names the parts and asks; **Undo anyway** also replaces those later changes. An undo is saved as your change and is in the audit trail. Other things an agent does, such as comments, runs, imported data or new projects, are not in this list; they are in the audit trail.

### Proposals

With **Propose changes**, what the agent saves to the project's saved parts is not saved but kept as a proposal, one per connection and project, which the agent can keep changing. The agent itself sees its proposed version when it reads the project, so it can build on it. Other changes, such as comments, imports, settings or project data that are not saved parts, are refused with the reason; it may still start runs. Open proposals are shown at the top of **AI agents**, with what each part would change. **Accept** saves the proposal as your change; **Reject** drops it. When someone saved a part since the agent started from it, Accept first asks, and **Accept anyway** replaces those changes.

### Waiting for runs

`wait_for_run` (simulation:run) waits until one run, or all of up to 20 runs, of a project finish and then answers with each run's status and result summary, as `get_run_status` gives it. It answers after `timeout_s` seconds at the latest (default 50, at most 600) with where each run stands, and the agent calls it again to keep waiting. Many AI apps end a tool call after about a minute, so the default stays under that.

### Comparing scenarios

`compare_project_scenarios` (project:read) gives the Tables tab's **Compare scenarios** table in one call: the current design and each scenario saved in the Tables tab side by side, with lines, route km, track km, stations, stops, km in tunnel and on bridges, fleet, vehicles in service, vehicle-km a year, places an hour, and the medium construction and yearly operating cost in the project's currency. It adds, from the benefit tables, the weekday riders of all lines (low, medium and high) and the people and jobs within walking reach of the stations and stops. Riders come from the benefit tables' formulas for every design, not from a demand run, so the designs are counted alike. Each scenario's figures come with their change from the current design in percent. It works everything out from the saved data as the page does, so it takes a few minutes, longer with many scenarios.

### Write-ups

`write_report` (project:read) makes a short report as one HTML file, which opens in any browser and prints to PDF: a title, a summary, and sections with text, a table and a map of the project, drawn as `view_map` draws it. The agent fills the tables with figures from the other tools. The file goes back to the agent, which hands it to you; it is not saved in MobSimLab. At most 40 sections, 8 maps and 300 rows a table.

## How the walk is measured

Walks follow the street network from OpenStreetMap at 4.5 km/h, avoid motorways and paths marked `foot=no`, add 20 s at each signalled crossing, and can be limited to step-free paths. Until population data is loaded, coverage counts the length of walkable street within the limit (labelled _street length proxy_); an agent can also send its own demand points (homes, jobs, schools), and the report then counts those. All defaults are in the assumption library (`walk.*`, `analysis.*`, `mode.stop_spacing_m`).

## Limits

- Agent scenarios live in your own workspace, not in shared projects yet; people cannot be invited to them.
- Rail lines without a timetable from the railway operations planner use run times from the vehicle's speed and acceleration, and the frequency the agent gives.
- In `plan_journey`, walks to and between stops are still straight-line distance × 1.3 (as in the [journey planner](journey-planner.md)).
- `export_gtfs` writes a weekday feed in which each line runs at its headways (one template trip per direction and period, repeated by `frequencies.txt`). It uses the GTFS plugin's exporter. The agent gives the time zone; the agency is the scenario name and this instance unless set. The feed is not run through the MobilityData GTFS Validator.
- A street analysis loads at most 64 street tiles (about 12 km × 12 km). When the study area, or the box round the stops, is larger, as for a national rail line, `coverage_report`, `find_coverage_gaps`, `walk_catchment` and `suggest_stop_locations` load only the streets within walking reach of the stops. Walks from the stops are measured as with the whole area, and the result says so in `streets_loaded`. Demand further from a stop is then counted only if the agent gives demand points; with the street-length stand-in, shares are of the surroundings of the stops. `accessibility_to_destinations` still needs an area within the limit.
- Each agent connection may have 2 runs queued or running at once; a third is refused until one finishes or is stopped. People starting runs in the simulator tab are not counted. You can also set daily limits per connection (see [What each connection may do](#what-each-connection-may-do)).
- Agents run the rail capacity run, sweeps of its settings and line designs. Headways are swept per line with `start_run`'s `sweep_headways`, as in the simulator tab. A KPI catalogue for runs, experiments over several scenarios and `compare_results` wait until scenarios can be simulated on the worker.
- MobSimLab answers agents with one response per call, so progress is read with `get_run_status`, not pushed as MCP progress notifications. To be told when a run finishes, an agent waits with `wait_for_run`.
- At most 200 scenarios per user, 2000 stops and 100 lines per scenario; calls are rate limited per connection.
