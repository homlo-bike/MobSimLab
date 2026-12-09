# ADR-0035: AI agents connect from outside through an MCP server; MobSimLab supplies deterministic scenario, benchmark and walk-coverage tools

- Status: Accepted, phases A and B implemented (2026-11-02), PTAL, the 15-minute city, exact stop placement, GTFS export, and simulation runs and sweeps on the worker (2026-11-16); see *Implementation status* at the end
- Date: 2026-11-01
- Deciders: product owner, architecture
- Related: FR-PLAT-05, FR-PLAT-06, FR-ASM-01..05, FR-DEM-03, FR-NET-01, C-10, ADR-0012 (audit), ADR-0013 (scenario overlays), ADR-0014 (results storage), ADR-0015 (OIDC), ADR-0017 (outbound gateway), ADR-0018 (no built-in AI), ADR-0020 (day types), ADR-0023 (job queue), ADR-0027 (collaboration), ADR-0031 (street routing), ADR-0032 (railway operations), ADR-0034 (journey time planner, in progress), [06 §9.3](../architecture/06-gis.md), [09 §2.2](../architecture/09-planning-models.md)

## Context

The product owner asked (2026-11-01) for a way to connect MobSimLab to AI, for example Claude, so that users can have **agents create, optimise and benchmark scenarios** for transport services, **measure the distance between stops or stations**, and **check whether a 15-minute walk rule is met**. Industry standards are to be used throughout.

Forces:

1. **ADR-0018 still holds.** There is no built-in AI. Results must be reproducible and every value cited, documented or a labelled educated guess. An agent is a *user of the simulator*, not part of it. Its reasoning is never an input to a result; only the scenario it builds is.
2. **Users already have agents.** Claude (claude.ai, Claude Desktop, Claude Code, the Claude API and Agent SDK) and other clients speak the **Model Context Protocol (MCP)**, an open protocol for exposing tools, resources and prompts to AI applications. Building an MCP server once makes MobSimLab usable from all of them, with the user's own subscription or API key. MobSimLab never holds a model key and never calls a model.
3. **Agents are fast and careless.** They will try hundreds of variants and can be steered by text they read (prompt injection). They must work only inside scenarios, within the user's permissions, with budgets, and leave an audit trail.
4. **The analyses must be useful without AI.** Stop spacing and walk coverage are standard planning checks. They belong in the product (map layers, reports), and the agent tools are thin wrappers over the same services.
5. **"The 15-minute rule" has several meanings** in practice, and each has a published method:

| Meaning | Established method | Reference |
|---------|--------------------|-----------|
| Everyone lives within an X-minute walk of a stop | Network walk catchment (isochrone) on the pedestrian graph, population covered | TCQSM 3rd ed. (TCRP Report 165, 2013), ch. 3 and 5 (service coverage); already used for `mode.catchment_m` |
| Access to public transport as a UN indicator | **SDG indicator 11.2.1**: share of population within 500 m walking distance of a low-capacity stop (bus, tram) or 1000 m of a high-capacity one (rail, metro, ferry), on the street network | UN-Habitat, SDG 11.2.1 metadata and *Global Urban Indicators* guidance |
| Access weighted by service level | **PTAL** (Public Transport Accessibility Level): walk time to stops (default 8 min to bus, 12 min to rail at 80 m/min) plus half the headway, summed as equivalent doorstep frequency | Transport for London, *Assessing transport connectivity in London* (PTAL methodology), 2015 |
| Frequent service only | "People near frequent transit": as above, counting only stops with a headway ≤ 15 min (or a set value) in the period | ITDP, *People Near Frequent Transit* metric; TCQSM service frequency LOS |
| Daily needs within 15 minutes (the "15-minute city") | Cumulative-opportunity accessibility: number of destinations by category reachable within 15 min walk (or cycle, or walk + transit) | Moreno et al., "Introducing the 15-Minute City", *Smart Cities* 4(1), 2021; Geurs & van Wee, *J. Transport Geography* 12(2), 2004 |
| Stop spacing | Distance between consecutive stops along the route, compared with mode guidance | TCQSM 3rd ed. (stop spacing and its trade-off with walk access); assumption library entries |

## Decision

### 1. One MCP server inside the API, no model inside MobSimLab

- A new NestJS module **`agents`** serves an MCP endpoint at **`/mcp`** using the **Streamable HTTP** transport of the current MCP specification (revision 2025-11-25 at the time of writing; the server negotiates the protocol version with each client). It runs in the existing `mobsimlab` container; no new service (ADR-0003).
- Every MCP tool is a **thin adapter over an existing module's service interface** (03 §4): the same validation (Zod / JSON Schema 2020-12), the same permission checks, the same rate limits, the same audit events. There is no logic that only agents can reach. Tool input and output schemas are generated from the same JSON Schemas as the OpenAPI 3.1 contract, so REST, UI and MCP cannot drift.
- MobSimLab is **inbound only** for AI: it does not call any model, store any model key or send project data to an AI provider. Data leaves the instance only because the user's own agent asks for it with the user's own credentials. The outbound gateway (ADR-0017) is unchanged.
- For clients that only speak stdio, we publish a small **`@mobsimlab/mcp-bridge`** CLI that forwards stdio to the remote endpoint with the user's token. It contains no tools of its own.
- Users can still drive the same features without MCP through the REST API (OpenAPI 3.1), for scripts and CI.

### 2. Authorization: OAuth 2.1 as the MCP spec requires, capped by the user's role

- `/mcp` is an **OAuth 2.1 protected resource**. It publishes **Protected Resource Metadata (RFC 9728)** and answers unauthenticated calls with `401` and a `WWW-Authenticate` header pointing at it, as the MCP authorization spec requires.
- MobSimLab runs a small **authorization server** in the `auth` module (metadata per **RFC 8414**, **PKCE (RFC 7636)** mandatory, **resource indicators (RFC 8707)** so tokens are bound to this instance's `/mcp`). Login is delegated to the instance's OIDC provider (ADR-0015), so there is still only one place where people sign in. We do not ask the OIDC provider to issue tokens to agents, because most providers do not support the dynamic client registration MCP clients use.
- **Client registration:** Client ID Metadata Documents where the client supports them, else **Dynamic Client Registration (RFC 7591)**, which an Admin can switch off in instance settings (then only pre-registered clients work).
- **Consent screen** shows the client name, the projects and the scopes. Scopes:

| Scope | Allows |
|-------|--------|
| `project:read` | Read network, lines, stops, timetables, assumptions, KPIs and run results of the chosen projects |
| `analysis:run` | Run analyses (stop spacing, catchments, coverage, accessibility). Read-only on project data |
| `scenario:write` | Create agent scenarios and edit them. Never the base network |
| `simulation:run` | Start, cancel and read simulation runs and experiments on scenarios, within the agent budget |
| `project:write` | Change a project's saved parts (lines, railway, zones, fares, preferences…) as its editors do. Never members, sharing, visibility or deletion |

  The effective permission is always **the intersection** of the token's scopes and the user's current project role (05). An agent can never do more than its user, and if the user loses a role the token loses it immediately.
- **Only Editors and above can connect agents** (product owner, 2026-11-01). Users whose role in a project is Viewer cannot authorise an agent for that project, not even with `project:read`; the consent screen lists only projects where the user is Editor or higher, and a token loses a project as soon as the user is demoted to Viewer there.
- Access tokens live 1 hour, refresh tokens rotate and expire after 30 days of non-use; both are revocable on a **Connected agents** page in the user's settings, which lists each client, its scopes, last use and recent actions. Tokens are stored hashed. For headless use (CI) a user can create a **personal access token** with the same scopes and an expiry date.

### 3. Agents work in scenarios only, and people promote

- An agent can create scenarios (ADR-0013 overlays) in projects where its user may edit. Every scenario it creates carries `origin = agent` and the client's name, and shows an "Agent" badge in the scenario list and history.
- An agent **cannot** edit the base network, promote a scenario to base, delete a scenario it did not create, change project sharing, users, providers or instance settings. Promotion stays a human action in the UI (ADR-0013, ADR-0027).
- Edits go through the **same command model** as the editors (add, move or remove a stop; change a route circuit per ADR-0029; set the frequency or headway per service period and day type; change vehicle type or fleet; add a rail line from stations per ADR-0032). A batch of commands is applied atomically and returns the validation results (the same checks the UI shows), so the agent sees what a planner would see.
- **Assumption overrides** by an agent use the normal audited override path (ADR-0018) with a required rationale, are scoped to the agent's scenario, and are listed as "agent override" in the assumptions report. An agent cannot add values to the assumption library.
- Every tool call that changes something writes an audit event (ADR-0012) with `actor = user`, `via = agent client`, the tool name and a hash of the arguments. Read calls are logged at INFO, not audited.

### 4. Tools, resources and prompts

The first set of tools (names are stable API; each declares MCP tool annotations such as `readOnlyHint`, `destructiveHint` and `idempotentHint`):

| Group | Tools | Notes |
|-------|-------|-------|
| Discover | `list_projects`, `get_project`, `list_scenarios`, `get_network_summary`, `list_lines`, `get_line`, `list_stops`, `search_places` | `search_places` searches the project's own OSM import, not the internet |
| Scenarios | `create_scenario` (from base or a parent scenario), `apply_changes` (command batch), `validate_scenario`, `diff_scenarios`, `delete_agent_scenario` | `delete_agent_scenario` only for scenarios the same client created |
| Analysis | `measure_stop_spacing`, `walk_catchment`, `coverage_report`, `find_coverage_gaps`, `suggest_stop_locations`, `accessibility_to_destinations`, `plan_journey` | §5 and §6; `plan_journey` wraps the journey time planner (ADR-0034) |
| Simulation and benchmark | `start_run`, `get_run_status`, `cancel_run`, `get_kpis`, `create_experiment`, `run_sweep`, `compare_results` | §7; long runs return a job id at once and report progress with MCP progress notifications |
| Export | `export_gtfs`, `export_report` | GTFS Schedule zip validated by the MobilityData GTFS Validator; report as PDF/HTML from the existing report service |

**Resources** (read-only, addressable by URI, so the agent can cite them): the KPI catalogue (§7), the assumption library with sources, the project's assumptions report, the JSON Schemas of the command model, and the result manifests of runs (ADR-0014). Map geometries are returned as **GeoJSON (RFC 7946)**, large tables as links to Parquet files the user can also download, never as megabytes of text in the conversation.

**Prompts** (MCP prompt templates the user can pick in their client): "Benchmark these scenarios", "Check walk coverage and stop spacing", "Find the cheapest change that reaches a coverage target". They describe a workflow with the tools; they add no hidden behaviour.

### 5. Stop and station spacing (deterministic, also in the UI)

`measure_stop_spacing(scenario, line?, mode?)` and a map layer in the line editor:

- **Along-route spacing** per route pattern and direction: the distance between consecutive stops measured on the route geometry (chainage of the stop's projection onto the route), which is what the vehicle drives. For rail, between the platform stopping points of ADR-0032 §1.
- **Walking distance between neighbouring stops** on the pedestrian graph, which shows overlapping catchments (two stops 250 m apart along the route can be 600 m apart on foot across a river).
- Per line and per mode: count, mean, median, 10th/90th percentile, min, max and a histogram; segments below or above the guidance range are flagged on the map.
- The guidance range comes from a new assumption-library entry **`mode.stop_spacing_m`** (low / central / high per mode, cited, TCQSM 3rd ed. as the first source, with UITP and national guidance added where the project's country has them). It appears in Project Preferences like every variable (FR-ASM-05). No spacing value is hard-coded.

### 6. Walk catchments and the 15-minute rule (deterministic, also in the UI)

- **Network, not crow-flies.** Catchments are computed on the walk edges of the unified graph (06 §6: footways, sidewalks, crossings, steps, pedestrian zones), never as circular buffers. A circular buffer is reported only as a comparison figure, because many published plans still use it.
- **Engine.** One **multi-source Dijkstra** from every stop (or every platform entrance) over the walk graph gives each node its walk time to the nearest stop. It is added to the `street-routing` crate (ADR-0031) as a walk profile, so the worker computes reports and the browser (WebAssembly) draws live isochrones while a planner drags a stop. Cost per edge is length ÷ `demand.walk_speed_kmh`, plus a delay per signalised crossing and a gradient factor (both new library entries, cited), and steps are excluded for the step-free variant (FR-DEM-03 accessibility penalty).
- **Population.** Population comes from the project's population layer (WorldPop or GHSL, 06) disaggregated to buildings where they exist, else to H3 cells at the resolution the demand model uses (09 §2.1). Coverage is the population of covered cells or buildings; the share is against the study area's total.
- **Rules are presets, the minutes are variables.** `coverage_report(scenario, preset, period, day_type)` with presets:

| Preset | Rule | Default |
|--------|------|---------|
| `walk_minutes` | Walk time to the nearest stop or station ≤ X min. **The headline number on every report** (product owner, 2026-11-01) | X = **15** (new entry `analysis.walk_rule_minutes`, editable); about 1.1 km at the central 4.5 km/h |
| `sdg_11_2_1` | 500 m to low-capacity, 1000 m to high-capacity stops, network distance | UN-Habitat definition, fixed so results are comparable between cities |
| `catchment_by_mode` | Mode catchment from `mode.catchment_m` | Matches the demand model's access links |
| `frequent_only` | As `walk_minutes`, counting only stops with headway ≤ H in the period | H = 15 min (`analysis.frequent_headway_min`) |
| `ptal` | TfL PTAL index and bands 0 to 6b per cell | TfL 2015 parameters, with the walk speed and access times taken from TfL's method rather than the project's |
| `fifteen_minute_city` | Count of destinations per category (food shop, primary school, GP or clinic, pharmacy, park, workplace) reachable within X min by walk, cycle, or walk + transit | Categories from OSM tags (list versioned in the library), X = 15 |

  Every report states the preset, the parameters and their basis, so "15-minute coverage: 82 %" is never shown without "walk, 4.5 km/h, network distance, all stops, weekday AM peak".
- **Walk + transit door to door.** "Within 15 minutes by walk and public transport" uses the journey time planner (ADR-0034, `crates/journey-planner`, RAPTOR over the scenario's timetable), not a separate router. It needs a **one-to-many** variant of the planner (every stop and cell reachable from an origin within a time budget), which the RAPTOR rounds already compute internally. Origins are sampled on the H3 grid and evaluated with the planner's `profile` query over the period's departure-time window; the reported value is the median over the window, as in standard accessibility analysis, so a single lucky departure does not count. Access and egress walks come from the walk-graph Dijkstra above, replacing the planner's current straight-line × detour-factor estimate once the walk graph exists.
- **Gaps and candidate stops.** `find_coverage_gaps` returns uncovered populated areas as GeoJSON polygons with their population. `suggest_stop_locations(k, line?)` solves the **Maximal Covering Location Problem** (Church & ReVelle, *Papers of the Regional Science Association* 32, 1974) on candidate points along existing routes (or along streets the mode may use, per ADR-0029), with a minimum spacing from `mode.stop_spacing_m`. It is solved with a greedy start and an exact MIP (HiGHS, MIT licence) under a time limit, and returns the population gained per added stop. It is a deterministic optimiser, not AI.

### 7. Benchmarking and optimisation

- **KPI catalogue.** A versioned YAML catalogue, reviewed like the assumption library, defines every KPI: id, name, unit, formula, aggregation over periods and day types (ADR-0020), direction (higher or lower is better) and source. The first entries follow established definitions: TCQSM quality-of-service measures (frequency, hours of service, service coverage, passenger load, reliability), **EN 13816** service-quality criteria for availability and time, UIC 406 capacity consumption for rail (ADR-0032), vehicle-km, vehicle-hours and peak vehicles, fleet including reserve, average journey time, wait, walk and transfers from the passenger engine, load factor, punctuality, CO₂e, OPEX, CAPEX, and the appraisal results of 09 §3. Agents and the UI read the same catalogue, so a benchmark means the same thing in both.
- **Experiments.** `create_experiment(scenarios[], day_types[], seeds[], kpis[])` stores a benchmark definition; running it fans out the runs through pg-boss (ADR-0023) and `compare_results` returns one table: KPI × scenario with the mean and the spread across seeds, and a flag when the difference between two scenarios is smaller than that spread. Runs are deterministic for a given input hash and seed, so the same experiment gives the same numbers tomorrow; an unchanged scenario is not run twice (results are reused by input hash).
- **Sweeps.** `run_sweep(scenario, parameters, design)` varies chosen variables (headways per period, fleet size, stop set, dwell, vehicle type) over a grid or a **Latin hypercube** design, in the worker, without one agent round trip per variant. Results come back as a Pareto front over the chosen KPIs (for example coverage against OPEX). The agent proposes structural changes (a new line, a re-routing); the sweep tunes numbers. That split keeps agents cheap and results explainable.
- **Budgets.** Each token has a run budget (simulated vehicle-hours and worker-minutes per day, set by an Admin, default modest) and a limit on concurrent runs; the normal per-user run limits (05) apply too. When the budget is spent the tools return a clear error with the reset time, never a silent queue.

### 8. Security

- The agent connection is added to the threat model (docs/security/threat-model.md) as a new actor and trust boundary.
- **Prompt injection.** Text that people typed into a project (names, comments, descriptions) is returned in clearly marked fields as data. No tool fetches arbitrary URLs, runs code, sends email or reaches beyond the projects the token was granted, so injected text has nothing dangerous to call. No tool can change permissions or sharing.
- **Least privilege** by scopes and role intersection (§2), project selection at consent, and the agent-only write area (§3).
- **Resource limits:** response size caps with pagination, run budgets, the existing rate limiter (05) keyed by token as well as by user.
- **Accountability:** audit events for every change (§3), the Connected agents page, and revocation that takes effect on the next call.

### 9. Delivery in phases

| Phase | Scope | Depends on |
|-------|-------|------------|
| A | MCP endpoint, OAuth 2.1 and consent, read tools, resources; `measure_stop_spacing`, `walk_catchment`, `coverage_report` (walk, SDG 11.2.1, by mode) | Phase 1 auth (done), walk graph build, population layer |
| B | Agent scenarios, `apply_changes`, `validate_scenario`, `diff_scenarios`; Connected agents page | Scenario overlays, editor command model |
| C | Runs, KPI catalogue, experiments and `compare_results`; `frequent_only`, `ptal` | Simulation, timetables (ADR-0032) |
| D | Sweeps, `find_coverage_gaps`, `suggest_stop_locations`, `fifteen_minute_city`, `plan_journey`, prompts, stdio bridge | Journey planner (ADR-0034), demand model |

The coverage and spacing analyses ship as map layers and reports in the same phases, so planners without an agent get them too.

## Alternatives considered

| Option | Why not |
|--------|---------|
| Built-in chat with Claude through the outbound gateway, using an instance-wide API key | Contradicts ADR-0018; the instance would send project data to a model provider and pay for it; results would depend on model output. The product owner confirmed (2026-11-01) that no optional in-app chat is wanted |
| REST API only, let each user write their own agent glue | Works for scripts (and stays available), but every agent client would need custom setup and tool descriptions; MCP is the open standard the major AI clients support |
| A separate MCP service or container calling the REST API | A third container (ADR-0003) and a second place for permissions and audit; an in-process module reuses both |
| Delegate token issuing for agents to the OIDC provider | Most providers lack dynamic client registration and audience-bound tokens for third-party MCP clients; a small authorization server in front of OIDC works with every provider |
| Agents edit the base network directly | One bad prompt changes everyone's base; scenarios plus human promotion make every agent change reviewable and reversible |
| Circular buffers for catchments | Overstate coverage across rivers, rail lines and motorways; network distance is the SDG 11.2.1 and TCQSM practice |
| Agents call `start_run` hundreds of times to optimise numbers | Slow, costly in tokens, hard to reproduce; in-worker sweeps with a documented design do the same deterministically |
| A built-in genetic or black-box optimiser for whole networks | Out of scope for now; structural design stays with the planner or the planner's agent, numeric tuning with sweeps and MCLP |

## Consequences

- Users can point Claude (or any MCP client) at `https://<instance>/mcp`, sign in once, pick projects and scopes, and ask it to build and compare scenarios. MobSimLab stays model-free and its results stay reproducible.
- Stop spacing and 15-minute walk coverage become standard reports and map layers for everyone, with the rule, the parameters and their sources printed next to every number.
- New work: the `agents` module, the authorization server and consent UI, the walk profile and multi-source Dijkstra in `street-routing`, the KPI catalogue, experiments and sweeps in the worker, the MCLP solver (HiGHS added to the licence gate), and the threat-model update.
- New assumption-library entries, each cited or documented: `mode.stop_spacing_m`, `analysis.walk_rule_minutes`, `analysis.frequent_headway_min`, `walk.crossing_delay_s`, `walk.gradient_factor`, and the destination category list for the 15-minute city preset.
- The MCP tool names and schemas become a public contract; changes follow the same versioning and deprecation rules as the REST API.
- MCP is young and its authorization part has changed between revisions. The adapter is kept thin and tested against the official MCP conformance tooling and Claude's connector, so a spec revision means updating one module.

## Product owner answers (2026-11-01)

1. **Headline rule:** a 15-minute walk to the nearest stop or station (`walk_minutes` preset). The other presets stay available as secondary figures.
2. **Viewers cannot connect agents.** Agent access needs the Editor role or higher in each granted project (§2).
3. **No optional in-app chat.** MobSimLab stays model-free; agents connect only from outside through MCP.

## Implementation status (2026-11-02)

Implemented (phases A and B), user guide in [docs/user/ai-agents.md](../user/ai-agents.md):

- `/mcp` (Streamable HTTP, stateless, JSON responses) in the API with 15 tools, 4 resources (KPI catalogue, assumptions, change schema, scenarios) and 3 prompts. Tools: `list_scenarios`, `get_scenario`, `get_assumptions`, `create_scenario`, `apply_changes`, `validate_scenario`, `diff_scenarios`, `delete_agent_scenario`, `measure_stop_spacing`, `coverage_report`, `find_coverage_gaps`, `walk_catchment`, `suggest_stop_locations`, `plan_journey`, `benchmark_scenarios`.
- Authorization server: RFC 9728 and RFC 8414 metadata, Dynamic Client Registration with the Admin switch, PKCE S256 only, RFC 8707 resource binding, rotating refresh tokens with reuse detection (reuse revokes the whole connection), revocation (RFC 7009), personal access tokens. Tokens are stored as SHA-256 hashes. The consent page is in the web app; the AI agents panel lists connections with recent actions, tokens, agent scenarios and the registration switch.
- Walk analysis in `street-routing` (`walk` module, also compiled to WebAssembly for the API): pedestrian graph from OSM, multi-source Dijkstra by time or distance, signal delay, step-free option, coverage over demand points / walkable street length / street cells with the crow-flies figure, 5-minute bands, catchment GeoJSON, stop spacing along the line and on foot, and greedy maximum-coverage stop suggestions.
- Assumption library: `mode.stop_spacing_m`, `analysis.walk_rule_minutes`, `analysis.frequent_headway_min`, `walk.crossing_delay_s`, exported for the API as `apps/api/src/agents/defaults.json`.

Differences from the design, because the pieces they depend on do not exist yet:

- **No server-side projects yet**, so agent scenarios live in the user's own workspace (`agent.scenario`) instead of ADR-0013 overlays, and the role check uses the instance role (Owner, Admin, Editor) instead of the per-project role. The consent page therefore has no project picker. Moving scenarios into projects is a follow-up once projects are stored on the server.
- **No population layer yet:** coverage uses walkable street length as a proxy, or demand points the agent supplies, and says which.
- **Rail timetables** from the railway operations planner are not on main yet: rail lines use kinematic run times from the vehicle defaults and the agent's headways, and journeys use frequency patterns.
- Exact MCLP with HiGHS is not added; `suggest_stop_locations` is greedy (within 1 − 1/e of optimal for this objective).

Deferred to phases C and D: `simulation:run` with runs, experiments and sweeps; GTFS export; Client ID Metadata Documents; the stdio bridge; conformance-suite runs in CI.

## Implementation status (2026-11-16): PTAL, 15-minute city, exact stop placement

Tool set 0.2.0:

- **PTAL** as the `ptal` preset of `coverage_report`: `access::ptal` in `street-routing` walks from every stop along the walk graph (distance, TfL's 80 m/min, 640 m bus and tram, 960 m rail, metro and light rail), keeps each line's nearest stop per point, and sums equivalent doorstep frequencies by the TfL method; bands 0 to 6b. Frequencies are the lines' headways in the period. Points are a 100 m street grid weighted by street length, or the agent's demand points.
- **15-minute city** as the tool `accessibility_to_destinations` (walk, cycle, walk + transit). `access::reach_counts` counts destinations per category within the limit from each origin; the cycle variant runs on a second graph built from the same OSM tiles with `walk::cycle_way`. Walk + transit uses the journey planner's one-to-many `reach` per origin and departure, with street-network walks from the stops (`access` sparse matrix), and reports the median over the departure window. The destination list (`apps/api/src/agents/destinations.ts`, version 2026-11-16) maps OSM tags to the six categories; destination tiles are fetched through the gateway like the walk tiles. New assumption `analysis.cycle_speed_kmh`.
- **Exact stop placement:** `suggest_stop_locations` returns the covering problem from the greedy run, and HiGHS (npm `highs`, MIT) solves the MIP in a worker thread under a time limit. The better of greedy and HiGHS is returned, with whether optimality was proved.
- Gradient (2026-11-23): the GIS tab gives the walk graph ground heights in 30 m squares from the shared terrain source, and each edge is timed with Tobler's hiking function on its own gradient, in the direction people walk to the stop, using the journey planner's `journey.walk_slope_k` rather than a separate `walk.gradient_factor`. The agent tools have no heights and still time walks as flat.
- Not done: the walk to the first stop in walk + transit is still the journey planner's straight line × detour factor.

## Implementation status (2026-11-16): GTFS export

Tool set 0.3.0 adds `export_gtfs` (scope `project:read`): the scenario's published timetable (the one `plan_journey` rides) written by the GTFS plugin's exporter (`crates/gtfs`, now also built for the API by `tools/wasm/build-api.sh`) as a weekday feed with `frequencies.txt`, zipped (stored) and returned as an embedded MCP resource with the row count of each file; at most 5 MB. The agent gives the IANA time zone. Running the MobilityData GTFS Validator on the result is not done: it is a Java tool the image does not ship.

## Implementation status (2026-11-16): simulation runs and sweeps (phase C, first part)

Tool set 0.4.0 adds the scope `simulation:run` and seven tools over the background worker of ADR-0023, scoped with the product owner (2026-11-16) to what the worker runs today: the simulator tab's rail capacity run.

- `list_projects`, `list_runs`, `start_run`, `get_run_status`, `cancel_run` and `rerun` act on the project's saved runs (`simulation.run`) through the same `RunsService` as the simulator tab, with the user's project role: every member reads runs, Owners and Editors start, stop and rerun them. A run's network can be copied from a saved run of the same project, so agents do not resend files. The audit records of runs name the agent connection and the tool.
- `run_sweep` stores a run of the new kind `sweep` (`db/migrations/0008_agent_runs.sql`). The worker (`worker/src/mobsim_worker/jobs/sweep.py`) runs the capacity run once per variant of a full grid or a seeded Latin hypercube (McKay, Beckman & Conover 1979) over the capacity settings, at most 200 variants with the period fixed, measures each variant and keeps the Pareto front over the agent's objectives. The settings and measures are listed in `apps/api/src/simulation/params.ts`.
- **Budgets:** each agent connection may have 2 runs queued or running at once (`AGENT_MAX_OPEN_RUNS`, checked under a per-connection transaction lock); people are not counted. The per-token daily budget of simulated vehicle-hours and worker-minutes set by an Admin is not built yet.
- Progress is read with `get_run_status`, because the endpoint is stateless with JSON responses; MCP progress notifications are not sent.
- Not done, as agreed: `get_kpis`, `create_experiment` and `compare_results`, and sweeps of headways, fleet size, stop sets or vehicle types. They need scenarios that the worker can simulate (the SUMO road simulation and drawn lines); the capacity run's own per-line headway sweep is available through `start_run`.

## Implementation status (2026-11-16): scenarios linked to a project

Tool set 0.5.0 lets an agent scenario name a project (the product owner's choice, 2026-11-16, under the rule that every value in the app is adjustable). `create_scenario` takes an optional `project_id`, and the change command `set_project` links or unlinks a scenario later; the link is stored in the scenario document. The user must be able to read the project, and this is checked again on every call that uses the link.

A linked scenario's analyses (coverage, gaps, catchments, stop spacing, suggestions, PTAL, 15-minute city, journeys, benchmarks, GTFS export, and the scenario's coverage in the web app) use the project's values from Project preferences → All parameters in place of the library's: mode speed, acceleration, braking, dwell, catchment, stop spacing guidance, recovery, layover, spares and colour, and the walk, cycle, frequency and change settings (`apps/api/src/agents/values.ts`). A value for the mode wins over one for every mode. Rail and tram running times are worked out again with the project's values, because they are part of a line's routing input. `get_assumptions` with `scenario_id` returns the values a scenario's analyses use. Unlinked scenarios keep the library's values.

## Implementation status (2026-11-30): rail lines on the linked project's track

Tool set 0.6.0. A rail, metro or tram line without a geometry of its own used straight lines between its stations even when the scenario was linked to a project whose railway drawing joins them (found in the Syria test run: 104 km instead of 121 km on the track). A linked scenario now reads the project's railway drawing with its other drawings. The drawing becomes a graph of its stations, tracks and switches (a track is cut where a switch sits on it), and a line whose stations each lie within 500 m of a station of the drawing follows the shortest drawn path from station to station. Its `source` is `project-railway`. If a station is not at a station of the drawing or no track joins two stations, the line stays on straight lines and its `issues` name the reason. The drawing is part of the line's routing fingerprint, so a changed drawing is measured again. `measure_stop_spacing` no longer calls straight lines a routed path. The server's version now carries the build (`version+commit`), and the instructions name the tool set.

## Implementation status (2026-11-30): street analyses for a long corridor

The analyses that measure walks from stops (coverage and its gaps, the walk catchment, PTAL, stop suggestions) refused an area of more than 64 street tiles, so a national rail line could not be analysed at all. For such an area they now load only the tiles within the longest walk (plus 300 m for snapping) of a stop (the product owner's choice, 2026-11-30). A walk of limited length never uses a street further away, so the walks are the same as with the whole area loaded. What changes is the demand: demand points the agent gives are all counted, but the street-length stand-in only exists where streets were loaded, so its shares describe the surroundings of the stops. Every such result carries `streets_loaded`, which says this. An area within the limit is loaded whole, as before. If even the tiles near the stops exceed the limit, the call is refused and the message names both counts.

## Implementation status (2026-12-08): agents read whole projects

The product owner (2026-12-08) asked that agents can use every tool the web app offers, in batches. They chose that agents will change project data directly, as an Editor does, behind a new permission granted when connecting (a later batch), and that members, sharing, visibility, deleting projects and the Admin panel stay out of reach of agents. This replaces §3's rule that agents never edit the base network, once that batch ships.

Tool set 0.7.0 is the first batch: reading. The scope `project:read` now also reads the projects the user is a member of, with the user's project role: `get_project` (what the project has saved: each drawing kind with version, size and who saved it, its saved results, what its `.mslab` file would hold, its plugins), `read_project_data` (one drawing, whole or at a `path`), `read_project_result` (a saved result, unpacked), `get_value_history` (the project's history, then the history of the file it was opened from) and `get_assumptions_report`. A value larger than 400 000 characters of JSON is returned as an embedded JSON resource with an outline of its keys. `list_projects` is listed for `project:read` as well as `simulation:run`. The assumptions report is the web app's own code (`apps/web/src/server/assumptionsReport.ts`), bundled for Node by `vite build -c vite.report.config.ts` into `apps/api/wasm/assumptions-report`, so the report cannot drift from the Preferences tab's.

## Implementation status (2026-12-08): road runs built as the page builds them

The product owner (2026-12-08) chose that agents start the demand, road and calendar runs exactly as the web app does, from the project's current data, one pull request per kind. Tool set 0.8.0 adds `start_road_run` (scope `simulation:run`, Owners and Editors). The run is built by the web app's own code (`apps/web/src/server/projectRuns.ts`: the Simulator tab's `buildScenario` with depot layouts checked by the depot engine and dwells from passengers), bundled for Node with the depot layout engine by `vite build -c vite.runs.config.ts` into `apps/api/wasm/project-runs`, and run in a worker thread per build. The bundle sets what the Workspace sets for an open project (weekday service day, own vehicles, plugins). The data the page asks the API for over HTTP (country figures kept with the project, WorldPop population, the buildings and places of a tile) the thread asks the API's main thread for, answered by the same services, so the agent's run reads the same figures as the page.

Tool set 0.9.0 adds `list_run_files` and `read_run_file` (scope `simulation:run`): a run's files (a demand run's `od.omx`), a road run's replay (gzip-compressed JSON, as stored) and the scenario a road run ran, attached as embedded resources of at most 20 MB; the scenario is JSON and can be read at a `path`.

## Implementation status (2026-12-08): the Tables tab's calculations on the server

The product owner (2026-12-08) chose that the Tables tab's calculations move to the server first, so that the calendar and demand runs, which read them, can be started by agents as the page starts them. Tool set 0.10.0 adds `get_cost_tables` (scope `project:read`): the cost estimate worked out by the web app's own code (`costTables` in `apps/web/src/server/projectRuns.ts`, the same bundle as the road run, now with the rail design engine), from the project's saved drawing as after **Recalculate**: the railway built with its terrain heights and its service lines published, the street lines, the plugin tools' cable car and ferry lines, the country's prices (the cost tables' country, else the calendar's, else the area's main country, else the country at the drawing) in the project's currency, and the value of land where tracks need it bought. The thread asks the API for terrain heights, the country at a point and the country's figures, answered by the same services and kept with the project as the page's routes keep them.

Tool set 0.11.0 adds `get_benefit_tables` (scope `project:read`): the benefit estimate worked out by the same bundle (`benefitTables`, now also with the journey planner engine), on top of the cost estimate as the Tables tab hands it on: the network timetable (street lines, the published trains, the plugin tools' lines), each station's zone from the buildings, places, WorldPop population and the GIS tab's regions, the travel times with and without each line from the journey planner, the cost estimate's spending and country, and the ridership of the demand run the project picked, moved with the frequency elasticity. Its riders per line are what the calendar runs read.

Tool set 0.12.0 adds `get_network_tables` (scope `project:read`): the network tables (`networkTables` in the same bundle, now also with the energy engine): each line's facts (`lineFacts`), the infrastructure quantities, each line's riders from the benefit tables, and the energy plugin's energy and emissions a year with the grid's emission intensity of the project's country (`GET /api/economy/appraisal`'s facts, kept with the project). The railway is built once for the network, cost and benefit tables. Where the terrain heights do not load, the page still shows the railway's design without service; the server leaves the design out too and says why.

Tool set 0.13.0 adds `start_calendar_run` (scope `simulation:run`, Owners and Editors): the calendar run built by the same bundle (`calendarRun`) as the Simulator tab's calendar run builds it: the Tables tab's figures (cost estimate, riders, energy) from the network tables, each day type's rail service published for the day shares and the heating and cooling, the periods with the weather variants of the project's climate, and the drawn railway with each day type's service lines for the worker. The plan and settings are checked against the calendar run's own schemas before the run is queued.

Tool set 0.14.0 adds `start_demand_run` (scope `simulation:run`, Owners and Editors): the demand model run built by the same bundle (`demandRun`) as the Demand section builds it: the zones (`hexZones` or the project's own, `activeZones`), their people, jobs and students (`loadZoneData`, `estimateZones` with the GIS tab's regions), the network's lines with their capacities and step-free stops (`transitOf`, `lineCapacities`, `withStepFree`), the country's figures in the project's currency from the cost tables, the street setups, the shared-bike feed and the observed figures. It is refused for the same reasons as on the page, and the body is checked against the runs route's own schema (`demandBody`) before the run is queued.

Tool set 0.15.0 adds `get_fare_tables` (scope `project:read`): the fare revenue table worked out by the same bundle (`fareTables`) on top of the benefit estimate as the Tables tab hands it on: each line's boardings a year, the fare structure and values the project set (`fares`), the Schematic tab's tariff zones with the stations placed by the network map's layout (only when there are zones, as on the page), each line's trips spread by the planner's own boardings or the estimate's, and the cost tables' currency and rate per international dollar (`lineTrips`, `fareEstimate`).

Tool set 0.16.0 adds `get_appraisal` (scope `project:read`): the appraisal worked out by the same bundle (`appraisalTables`) on top of the network tables as the Tables tab hands them on: the cost estimate and prices, the benefit estimate, the fare revenue table's input, the energy estimate, the country's facts (`GET /api/economy/appraisal`'s, kept with the project), the demand run the project picked, the GIS tab's regions, the appraisal settings (`appraisal`), and crowding and reliability against the base scenario from the saved scenarios and the saved archive of system tests (`test-archive`). The answer leaves out each row's Monte Carlo draws and year-by-year flows. The GIS tab's last access-to-opportunities result lives only in the open page, so access by income band is left out and the notes say so.

Tool set 0.17.0 starts batch 4 (maps and exports) with `export_network_gis` and `export_rail_alignments` (scope `project:read`): the GIS tab's network export (`gisExport` in the same bundle: `projectLayers` with the rail engine's view and the published line paths, then `exportFile`) and the railway's alignments (`alignmentExport`: the rail engine's `exportAlignments` after every ground height it needs is loaded through the API's terrain service; without heights the profiles are left out and the answer says so), each with the project's rail design rules set as the Workspace sets them. The file comes back attached to the tool's answer, text as text and bytes as base64, under the name the page gives it.

Tool set 0.18.0 adds `export_timetables` and `export_demand_zones` (scope `project:read`): the Tables tab's timetable downloads (`timetableExport`, now with the GTFS engine in the bundle: each day type's rail service published with the terrain heights as the timetables publish it, the street lines, cable cars and ferries with `linesOn`, then `timetableCsv`, or `allDays` and the GTFS engine's export with the calendar's holidays and weekend; the feed's agency is this instance unless the agent names one, and its time zone is the agent's, UTC by default, where the page takes the browser's) and the Demand section's zones (`demandZonesExport`: `activeZones` over `hexZones`, then `zonesToGeoJson`). The project-wide GTFS feed sits beside `export_gtfs`, which exports an agent scenario.

Tool set 0.19.0 adds `export_road_run_parquet` (scope `simulation:run`) and `export_project_file` (scope `project:read`): a finished road run's Parquet tables as the Simulator tab downloads them (`roadParquet` in the same bundle: `roadTables` with the run's replay, gunzipped by the API, then `parquetFile` and `zipFiles`; without a replay the trajectories and stop times are left out and the answer says so), and the project's `.mslab` file made by the same `MslabService.export` as **Save as file**, with the same choices (runs, map data, results, vehicles, comments, history, each kind of fetched data). The agents module now provides the `.mslab` services and imports the geodata and population modules they need. Files larger than an agent can take (20 MB, as `read_run_file`) are refused with what to leave out.

Tool set 0.20.0 adds `export_schematic_map` (scope `project:read`). The product owner (2026-12-09) chose SVG and PNG, as the UI offers them. The bundle (`schematicMap`) draws the page's own `NetworkMap` or `StripMap` with React's `renderToStaticMarkup`, after it has what the off-screen export waits for: the railway built with its terrain heights (`withRailDetails`), the line's height profile, and the water round the network (a new `water` data call, answered by the street network service as `GET /api/street-network/water`). `standaloneSvg` makes the markup the file the page saves (`svgText`): the namespace, no app classes or styles, no `data-ui` elements, the light colour of dark-mode colours. For a PNG the API draws that SVG on white with resvg (`@resvg/resvg-js`, MPL-2.0) at the page's scale (twice the drawing, or more so names are 10 px; `pngScale` caps very large maps). The page's canvas uses the browser's fonts; the server uses the system's, so the image installs `fonts-dejavu-core` and resvg falls back to DejaVu Sans. The print dialog (PDF) stays in the page. Labels are in English, where the page uses the planner's language.

Tool set 0.21.0 starts batch 5, agents editing project data, with the scope `project:write` and the tool `edit_project_data`. The product owner (2026-12-09) chose a general tool first, then tools per editor for street lines and the railway, where the page works out routes and snapping. The tool saves one drawing kind through `ProjectsService.saveDrawing`, the path of the page's `PUT /api/projects/:id/drawings/:kind`: the role check (Owner or Editor), the version check against `base_version` (a stale version is refused before saving, a race in between by the service's 409), the kind's outline (`DRAWING_KINDS`), the size limit, the project's audit chain and the live change feed. The change is a JSON Patch (RFC 6902, `agents/json-patch.ts`, applied to a copy, prototype keys refused) or the whole document. `ProjectActor` gains `agent` (connection, client, tool), which `project.drawing_saved` records. Existing connections keep their scopes; a connection gets `project:write` only when the person grants it. Showing agents live in the project (presence, an agent label on saves) comes after batch 7 (product owner, 2026-12-09).

Tool set 0.22.0 adds the first per-editor tools of batch 5: `add_street_line`, `change_street_line` and `remove_street_line` (scope `project:write`). The bundle's `streetLineChange` builds the line as the street line tool and Suggest lines do (`streetRulesFrom`, the engine's `defaultProfile` and `defaultRules`, `DEFAULT_TIMING`, `depotAuto`), loads the street tiles round straight lines between its points and the tiles next to them (at most 150; a new `streetTile` data call answered by `StreetNetworkService.tile`, main roads only where the project holds the tile so) into the street-routing engine (`street_routing_wasm_bg.wasm`, now in the bundle), places the points and keeps the engine's route. Like `routeDraft`, the line keeps no route fingerprint, so the street line tool routes it again with street setups, junctions, delays, level crossings and the depot when opened. A change of name, colour or timetable keeps the saved route. `ProjectRunsService.streetLineChange` checks the role and the version, builds in the thread, checks the outline and size, and saves through `ProjectsService.saveDrawing` with the agent in the audit trail.

Tool set 0.23.0 adds the railway tools of batch 5 (scope `project:write`; `check_railway` with `project:read`). The product owner (2026-12-09) asked for everything the railway tool does; this first part covers stations, tracks, removing elements and service lines, and switches, signals, yards, slips and publishing the timetable follow. The bundle's `railwayEdit` (`apps/web/src/server/railEdit.ts`) uses the tool's own document functions: `addStation`, `newTrack` with `pickConnection` choosing the station end and station tracks as a click toward the other end would, `autoLeads` with the design's lead rule, `turnoutFacingBranch`, `joinAtFreeEnds`, `deleteElement`, `addLine` (empty, with the project's vehicles), `updateLine`, `removeLine` and `rememberIds`. It runs with the project's rail rules, vehicles and plugins (`withRailRules`, `inProject`), then builds the railway with its terrain heights (`buildWithTerrain`; without heights the build goes on and says so) and gives the findings, errors first. `ProjectRunsService.railwayEdit` checks the role and the version of the railway, checks the outline and size, and saves through `ProjectsService.saveDrawing` with the agent in the audit trail.

Tool set 0.24.0 completes the railway tools of batch 5: `add_rail_switch` and `change_rail_switch` (the switch on the track point nearest the given point within 30 m, crossovers with the length their element needs as in the editor), `add_rail_signal`, `change_rail_signal` and `reset_rail_signals` (`signalAnchor`, `addSignal`, `updateSignal`, `resetSignals`), `set_rail_yard` and `remove_rail_yard`, `set_rail_slip`, `accept_rail_finding` and `withdraw_rail_finding` (`acceptFinding`, `withdrawFinding`, with the finding's own `accept` place), a switch's free leg as a track end, the track inspector's corner radii, transitions and levels, leads, directions, storage role and single-track stretches, and `publish_rail_timetable`. Publishing is the bundle's `railwayPublish`: the railway built with every terrain height (publishing stops when they do not load, as in the editor), the network check, each day type with lines planned with `dayEngineLines` and `publishOptionsFrom`, and the weekday timetable saved as `rail-timetable` with `publishedLinePaths`, from the railway version the agent read. `check_railway` adds the catalogue (turnouts, slip elements, the project's trains) and the switches, signals, diamond crossings and yards with their ids. Service line answers add the stations a line's trains cannot reach.

Tool set 0.25.0 starts batch 6, imports: `get_map_data_status`, `import_osm`, `import_elevation`, `cancel_map_data_import`, `remove_map_data_import`, `list_population_layers`, `import_population`, `upload_population_file`, `change_population_layer`, `set_primary_population_layer` and `remove_population_layer`, through `GeodataService` and `PopulationLayersService` as the GIS tab's panels use them (role checks and limits there). The product owner (2026-12-09) chose that an agent hands a file either in the call or as a link the server downloads, although the page has no import from a link. `agent-file.ts` reads a link with the outbound gateway's `publicFetch` (public addresses only, checked at the connection, against DNS rebinding); redirects, which `publicFetch` never follows, are followed up to five times, each only to another public https link with a host name; the download has the import's own size limit (`readLimited`, or the service's limit while streaming to disk) and a 15-minute time limit. Files in the call are text or base64, at most 20 MB.
