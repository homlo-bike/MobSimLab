# Architecture Decision Records

ADRs 0001 to 0030 were accepted on 2026-10-27; each later ADR gives its own date in its Status line. New ADRs start as Proposed. Template: [0000-template.md](0000-template.md).

| ADR | Title | Status |
|-----|-------|--------|
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [0002](0002-license-agpl.md) | Licence MobSimLab under AGPL-3.0-or-later | Accepted |
| [0003](0003-deployment-topology.md) | Exactly two containers; simulation runs as supervised processes inside `mobsimlab` (amended 2026-12-29: the simulation worker has a container of its own) | Accepted |
| [0004](0004-polyglot-runtime.md) | NestJS for the API, Python for the simulation worker, Rust for compute kernels | Accepted |
| [0005](0005-sumo-road-engine.md) | Eclipse SUMO via libsumo is the road traffic engine | Accepted |
| [0006](0006-rail-operations-kernel.md) | Custom rail operations kernel in Rust, with OSRD as reference and validation oracle | Accepted |
| [0007](0007-co-simulation.md) | Lock-step co-simulation between SUMO and the rail kernel with portal handover | Accepted |
| [0008](0008-vehicle-geometry.md) | One-dimensional authoritative motion with derived multi-body geometry | Accepted |
| [0009](0009-unified-graph.md) | One unified transport graph in PostGIS, one routing library, engine-specific exports | Accepted |
| [0010](0010-osm-import-paths.md) | OSM import via Overpass for small areas and PBF extracts for large areas | Accepted |
| [0011](0011-identifiers-and-metadata.md) | UUIDv7 global identifiers and a shared metadata envelope | Accepted |
| [0012](0012-audit-trail.md) | Append-only, hash-chained audit trail separate from logs | Accepted |
| [0013](0013-scenario-overlays.md) | Scenarios as copy-on-write overlays on the base network | Accepted |
| [0014](0014-simulation-results-storage.md) | Simulation trajectories in Arrow/Parquet files, aggregates in PostgreSQL | Accepted |
| [0015](0015-oidc-first-owner-setup.md) | OIDC-only authentication; first user becomes Owner in setup mode | Accepted |
| [0016](0016-secrets-and-credential-encryption.md) | Docker secrets for instance secrets; envelope encryption for provider credentials | Accepted |
| [0017](0017-outbound-gateway.md) | All outbound HTTP through one gateway module | Accepted |
| [0018](0018-assumption-engine.md) | Deterministic assumption engine with cited or documented values; no built-in AI | Accepted |
| [0019](0019-demand-model-aequilibrae.md) | Four-step demand model built on AequilibraE | Accepted |
| [0020](0020-multi-year-day-types.md) | Multi-year simulation through representative day types and calendar expansion | Accepted |
| [0021](0021-project-file-format.md) | Versioned `.mslab` ZIP project format with JSON Schemas | Accepted |
| [0022](0022-logging.md) | Logging with Pino (frontend) and Winston (backend), DB sink WARN and above | Accepted |
| [0023](0023-job-queue-pg-boss.md) | Job queue in PostgreSQL with pg-boss | Accepted |
| [0024](0024-map-rendering.md) | MapLibre GL for the map, deck.gl for moving vehicles and heavy overlays | Accepted |
| [0025](0025-schematics-loom.md) | Generate schematic diagrams with LOOM, edit them in our SVG editor | Accepted |
| [0026](0026-vehicle-catalogue-provenance.md) | Vehicle catalogue as sourced JSON files with per-field provenance | Accepted |
| [0027](0027-collaboration-model.md) | Optimistic locking, presence and scenario branches instead of real-time co-editing | Accepted |
| [0028](0028-persistence-semantics.md) | Persistence rule applies to modelled assets; background traffic and passengers are declared demand | Accepted |
| [0029](0029-street-service-line-authoring.md) | Street-based service lines are drawn as an ordered point circuit, routed on the road graph | Accepted |
| [0030](0030-railway-design-tool.md) | Railway design is station-first, drawn to scale from engineering elements | Accepted |
| [0031](0031-street-routing-in-browser.md) | One street routing crate, compiled for the worker and, as WebAssembly, for the map editor | Accepted |
| [0032](0032-railway-operations-management.md) | Railway operations management: rail lines from stations, conflict-free timetables on blocking times, traffic management that reschedules | Accepted |
| [0033](0033-railway-editor-implementation.md) | Railway editor: one Rust geometry crate, run in the browser as WebAssembly | Accepted |
| [0034](0034-journey-planner.md) | Journey time benchmark: RAPTOR over a GTFS-shaped published timetable, in Rust and WebAssembly | Accepted |
| [0035](0035-ai-agent-integration-mcp.md) | AI agents connect from outside through an MCP server; MobSimLab supplies deterministic scenario, benchmark and walk-coverage tools | Accepted |
| [0036](0036-plugins.md) | Plugins add modes, infrastructure, calculations and schematics as signed packages of data and sandboxed WebAssembly, installed by Admins and enabled per project | Accepted |
| [0037](0037-cable-car-and-ferry-lines.md) | Cable car and ferry service lines: two new mode families drawn station-first, frequency-based gondolas and timetabled ferries with berths | Accepted |
| [0038](0038-service-line-noise-map.md) | Estimated noise map of service lines with CNOSSOS-EU: live corridor in the editors, full map as an analysis layer, exposure into the appraisal | Accepted |
| [0039](0039-cost-estimate.md) | Construction and operating cost tables from sourced unit costs (low, medium, high), construction types set in the railway editor and World Bank price levels | Accepted |
| [0040](0040-benefit-estimate.md) | Economic and social benefit tables: travel times with and without each line, WorldPop, OpenStreetMap and World Bank data, editable formulas, GIS regions that take priority | Accepted |
| [0041](0041-schematic-layout-in-browser.md) | Schematic diagrams laid out in the browser first, LOOM kept for the large-network layout | Accepted |
| [0042](0042-on-demand-dispatch-simulation.md) | On-demand dispatch simulation: one random day of an on-demand zone, booking by booking, with cheapest insertion under wait and ride limits, in the browser | Accepted |
| [0043](0043-road-depots.md) | Road depots shared by the street lines: drive-through lanes in straight or angled bays laid out in Rust, swept-path check, driving network, capacity and dynamic sizing | Accepted |
| [0044](0044-fare-revenue.md) | Fare revenue from the ridership estimate: flat, zonal (Schematic tariff zones) or distance-based fares, passes, discount groups, fare elasticity, yearly changes, evasion and collection cost, with a Monte Carlo range | Accepted |
| [0045](0045-appraisal.md) | Appraisal: ENPV, ERR, BCR, FNPV and FIRR per line from the cost, fare, demand and benefit tables, the users' benefit from the demand model's logsum, Monte Carlo range, tornado chart, switching values, standard tests and a weighted-sum multi-criteria analysis | Proposed |
| [0046](0046-osm-dem-import.md) | OpenStreetMap (Overpass, Geofabrik or an uploaded .osm.pbf) and Copernicus GLO-30 elevation imported into PostGIS per project area, read by the map tools with the live services and Open-Elevation as fallbacks | Proposed (first version built) |
| [0047](0047-lane-geometry-osm2streets.md) | Lane and junction shapes on the GIS map from osm2streets (Apache-2.0), drawing only, in a separate WebAssembly module; minimum Rust version 1.88 | Proposed (first version built) |
| [0048](0048-calculations-on-the-server.md) | The page's engines and plugin code run on the server (Node worker threads over Socket.IO at `/api/compute`); the page shows and plays; drawing helpers, tests and the static viewer stay in the page | Accepted |
| [0049](0049-line-design.md) | Line networks and headways are designed on the background worker from a demand run, within a fleet or cost limit, scored with the planner's weights and saved as scenarios; the form and agents share one save endpoint | Accepted |
| [0050](0050-api-reference-and-tokens.md) | Every REST route is documented from its own decorators and zod schemas (OpenAPI 3.1 at `/api/openapi.json` and in docs/api); Owners and Admins make API tokens for scripts with chosen permissions, projects and expiry, acting as their maker | Accepted |
| [0051](0051-scenario-membership.md) | Every network object belongs to one scenario or more (`scenarios` list, base scenario when absent); the workspace shows the chosen scenario's objects and merges tool changes back into the whole drawing | Proposed (first version built) |
| [0052](0052-drawing-version-history.md) | Every save of a project part keeps a version (all of the last day, hourly for a week, then daily); a History panel previews railway versions on the map and restores any version as a new save; the browser holds a railway save that removes most of it until confirmed | Accepted |
| [0053](0053-switch-pins.md) | A switch can be pinned to its place on the map (`pin`: x, y and the chainage it had there); the build puts a pinned switch at its track's point nearest the pin, so a change to the track's curves no longer moves it; the editor and the agent's rail tools pin switches as they save | Accepted |
| [0054](0054-background-jobs-process.md) | Background jobs (population and map data imports, area facts, street tiles) run in a `jobs` process of their own, beside the API, taking them from pg-boss queues with their own limits and database connections; moved one queue per pull request, population imports first | Accepted |
