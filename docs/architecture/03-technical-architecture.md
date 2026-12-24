# 03 — Technical architecture

## 1. Architectural style

MobSimLab is a **modular monolith** for the API plus **separate compute processes** for simulation and modelling. A modular monolith keeps deployment simple (one image) while module boundaries are enforced in code (NestJS modules with explicit public interfaces, lint rules forbidding cross-module imports of internals). Compute processes are separate because they have different runtime needs (CPU-bound, native libraries, long-running) and must not affect the API's availability (see [C-01](00-challenged-assumptions.md#c-01--one-application-container-for-frontend-backend-gis-routing-sumo-and-rail-simulation--high--decision-needed), ADR-0003, ADR-0004).

Communication rules:

- **UI ↔ API:** HTTPS JSON (REST, OpenAPI 3.1), plus one WebSocket per client for live simulation frames, presence and notifications.
- **API ↔ workers:** jobs in PostgreSQL via `pg-boss` (durable, retried, visible). Live frames over a local Unix domain socket (MessagePack). Results written to PostgreSQL and the project volume.
- **Workers ↔ PostgreSQL:** direct, with a dedicated database role that can only read inputs and write results for the run it owns.
- **Anything ↔ the internet:** only through the **Outbound Gateway** module in the API (ADR-0017). Workers have no outbound internet access.

## 2. Runtime view

```mermaid
flowchart LR
  subgraph Browser
    UI["React SPA<br/>MapLibre + deck.gl<br/>React Query + Zustand"]
  end
  RP["TLS reverse proxy<br/>(operator-provided)"]
  subgraph mobsimlab["container: mobsimlab (s6-overlay)"]
    API["api<br/>NestJS :8080<br/>serves SPA + REST + WS"]
    JOBS["jobs<br/>Node, no HTTP<br/>population and map data imports,<br/>runs' street tiles (ADR-0054)"]
    W1["sim-worker #1<br/>Python + libsumo<br/>+ Rust rail kernel (PyO3)<br/>+ AequilibraE"]
    W2["sim-worker #n"]
    TR["tool-runner<br/>netconvert, osmium,<br/>osm2pgsql, GTFS Validator (JRE), LOOM"]
  end
  subgraph pg["container: postgres"]
    DB[("PostgreSQL 16<br/>+ PostGIS 3.4<br/>+ postgis_raster")]
  end
  VOL[("volume: mobsimlab-data<br/>projects, run outputs,<br/>caches, logs")]
  EXT["External providers<br/>Overpass, WorldPop, GHSL,<br/>Nager.Date, Mobility DB, tiles…"]

  UI -- HTTPS/WSS --> RP --> API
  API <-->|SQL| DB
  JOBS <-->|SQL + pg-boss| DB
  W1 <-->|SQL| DB
  W2 <-->|SQL| DB
  TR <-->|SQL| DB
  API <-->|UDS frames| W1
  API <-->|UDS frames| W2
  API -- jobs via pg-boss --> DB
  W1 --- VOL
  API --- VOL
  TR --- VOL
  API -->|Outbound Gateway only| EXT
```

## 3. Technology stack

| Layer | Choice | Licence | Why |
|-------|--------|---------|-----|
| UI framework | React 18, TypeScript 5, Vite | MIT | Brief |
| Map | MapLibre GL JS 4 | BSD-3-Clause | Brief; open fork of Mapbox GL |
| Moving objects / large overlays | deck.gl 9 (MapLibre interleaved mode) | MIT | GPU instancing for thousands of animated vehicles; MapLibre symbol layers do not scale to that (ADR-0024) |
| Server state | TanStack React Query 5 | MIT | Brief |
| Client state | Zustand | MIT | Brief |
| Styling / components | Tailwind CSS, shadcn/ui (Radix primitives) | MIT | Brief |
| Geometry in browser | Turf.js | MIT | Mature, small functions |
| Schematic editor | SVG via React + d3-shape | ISC | Curves and drag, no canvas framework needed |
| Forms / validation | react-hook-form + Zod | MIT | Same Zod schemas generate API contracts |
| Frontend logs | Pino (browser build) | MIT | Brief |
| i18n | i18next | MIT | NFR-I18N-01 |
| API | NestJS 10 on Node.js 24 LTS | MIT | Brief |
| ORM / SQL | Kysely (typed SQL builder) + raw SQL for PostGIS | MIT | Full control over spatial SQL; no ORM magic over PostGIS (ADR-0009) |
| DB migrations | `node-pg-migrate` (SQL files) | MIT | Plain SQL migrations reviewed like code |
| Job queue | pg-boss | MIT | Queue in PostgreSQL; no extra service (ADR-0023) |
| Auth | `openid-client` | MIT | Certified OIDC RP library |
| Backend logs | Winston | MIT | Brief |
| Validation | Zod (API), JSON Schema 2020-12 (files), Ajv | MIT | One schema source |
| Security middleware | helmet, `@nestjs/throttler`, csrf-csrf | MIT | CSP, headers, rate limiting, CSRF |
| Sim worker | Python 3.12 | PSF | libsumo, AequilibraE, SUMO tools |
| Road simulation | Eclipse SUMO 1.2x via libsumo | EPL-2.0 (secondary GPL-2.0+) | Brief (ADR-0005) |
| Rail kernel | Rust (stable), PyO3, `petgraph`, `pathfinding`, `rayon` | MIT/Apache-2.0 | Performance and safety (ADR-0006) |
| Demand model | AequilibraE | see compliance report | Mature four-step toolkit (ADR-0019) |
| Numeric | NumPy, SciPy, pandas, PyArrow | BSD / Apache-2.0 | Standard |
| Results files | Apache Arrow IPC / Parquet | Apache-2.0 | Columnar, compressed, readable by everyone (ADR-0014) |
| GIS tools | GDAL/OGR, osmium-tool, osm2pgsql | MIT / GPL-3.0 / GPL-2.0+ | Invoked as separate programs |
| GTFS validation | MobilityData GTFS Validator | Apache-2.0 | Brief |
| Schematic layout | LOOM (octi, topo) | GPL-3.0 | Mature octilinear transit map layout (ADR-0025) |
| Database | PostgreSQL 16 + PostGIS 3.4 | PostgreSQL / GPL-2.0+ | Brief |
| Process supervisor | s6-overlay | ISC | Multiple processes in one container (ADR-0003) |
| Contracts | JSON Schema → `json-schema-to-typescript`, `datamodel-code-generator`, `typify` | MIT/Apache | One source for TS, Python, Rust types |

## 4. Backend module structure (NestJS)

Each module owns its tables (schema) and exposes a service interface. Other modules may only call that interface.

| Module | Responsibility |
|--------|----------------|
| `core` | Config, global ID, metadata envelope, error model, i18n |
| `auth` | OIDC login, sessions, CSRF, first-owner setup mode |
| `iam` | Users, groups, instance roles, project roles, permission checks (policy engine) |
| `audit` | Append-only hash-chained audit writer and reader |
| `logging` | Winston setup, sinks, frontend log ingestion, redaction |
| `projects` | Projects, visibility, sharing, preferences, scenarios |
| `sources` | Source registry, attribution, licences page data |
| `assumptions` | Assumption library, resolution, overrides, sensitivity registry |
| `providers` | Provider configs, encrypted credentials, health checks |
| `gateway` | Outbound HTTP: allowlist, SSRF guard, throttle, retry, cache, tile proxy |
| `gis` | OSM import orchestration, population, DEM, layer catalogue, vector tiles (ST_AsMVT) |
| `network` | Unified graph, edges/nodes, track alignment, validations |
| `stations` | Stations, platforms, naming, grouping, platform validator |
| `transit` | Lines, routes, patterns, stops, GTFS import |
| `vehicles` | Catalogue loading, vehicle types, custom vehicles, fleet |
| `depots` | Depot geometry, slot generation, capacity checks |
| `timetables` | Timetable generation workflow, conflict checks, exports |
| `simulation` | Run definitions, scheduling, live frame relay, results index |
| `demand` | Demand model configuration and run orchestration |
| `costing` | Cost model, appraisal, externalities, sensitivity |
| `schematics` | Diagram generation (via LOOM) and editable diagram storage |
| `files` | Project import/export (`.mslab`), uploads, virus/size checks |
| `collab` | Presence, comments, notifications, optimistic locking helpers |
| `admin` | Instance settings, user admin, auto-registration toggle |

Python `sim-worker` packages: `mobsim_worker.jobs`, `.road` (SUMO adapter), `.rail` (bindings to the Rust crate), `.cosim`, `.demand`, `.timetable`, `.results`, `.kinematics`.

Rust workspace crates: `rail-model` (types), `rail-dynamics` (running-time calculation), `rail-interlocking` (routes, locking, signals), `rail-dispatch` (dispatching, platform assignment, rerouting), `rail-sim` (event loop), `kinematics` (axle/bogie/body pose derivation for all vehicles), `street-routing` (road graph view and legal street paths for bus, BRT, trolleybus and intercity bus, ADR-0031), `street-routing-wasm` (the same router for the map editor), `rail-design` (railway stations, fitted alignments, levels, catalogue switches, crossings and design checks, ADR-0033), `rail-design-wasm` (the same geometry for the railway editor), `mobsim-py` (PyO3 bindings).

## 5. Frontend structure

Feature-sliced folders: `app/` (shell, routing, providers), `features/<feature>/` (map, layers, network-editor, stations, vehicles, depots, timetable, simulation-view, demand, costing, schematics, assumptions, sources, admin, project-files), `entities/` (typed API hooks generated from OpenAPI), `shared/` (ui kit from shadcn, map utilities, logging, i18n).

The map is the root view. Panels are dockable side sheets and a bottom drawer (timetables, charts). The simulation view swaps editing tools for playback controls and makes all stores read-only.

## 6. Logging

| Level | Numeric | Use |
|-------|---------|-----|
| TRACE | 10 | Very detailed flow, off in production |
| DEBUG | 20 | Diagnostic detail |
| INFO | 30 | Normal significant events |
| WARN | 40 | Unexpected but handled |
| ERROR | 50 | Operation failed |
| CRITICAL | 60 | Service-level failure, needs operator |
| AUDIT | — | Not a severity. Routed to the audit module (ADR-0012) |

- **Backend (Winston):** JSON lines. Sinks: console (all levels ≥ configured), rotating file in `/data/logs` (≥ configured), PostgreSQL `logs.entry` (WARN+ only, 30-day retention via partition drop). The level is set with `MOBSIMLAB_LOG_LEVEL` (default INFO); an Owner or Admin can change it while the server runs under **Administration → Audit log → Server log level** (`PUT /api/admin/log-level`), which holds until the next restart and is written to the audit log. At DEBUG and below, every answered request is one entry of module `http` with method, path (without the query string), status and duration in ms. At every level, a server error (5xx) is an ERROR entry, a request slower than 10 s a WARN entry, and a caller that hung up after waiting 10 s or more (a client or proxy timeout) a WARN entry, each with the request's user, project and run. Every answer carries its `requestId` in the `X-Request-Id` header, so a bug report can name the entries of that request. Every entry carries `requestId`, `userId` (pseudonymous), `projectId`, `runId`, `module`.
- **The API process (module `process`):** an INFO entry at start with the version, build, Node version and heap limit; a CRITICAL entry with the stack, version and build for an uncaught exception or unhandled promise rejection, before the process exits with code 1; an INFO entry when it is asked to stop (SIGTERM); Node's own warnings as WARN. The heap is looked at every 15 s: a WARN entry at 80% of the limit and an ERROR entry at 95%, each listing the requests being answered, longest first, and written again only once the heap is back under 70%. On a fatal error that no JavaScript handler sees, such as running out of heap, Node writes a diagnostic report (stacks, heap spaces, open handles; without the environment and network interfaces) to `/data/logs/reports` (the 10 latest are kept), and the next start logs it as an ERROR entry.
- **MCP tool calls (module `mcp`):** a tool that threw is an ERROR entry with the stack; a tool that answered with an error, a call the agent hung up on before the answer, and a call slower than 60 s (besides the time it was asked to wait) are WARN entries; every other call is a DEBUG entry. Each names the tool, the project, scenario or run the call names, the agent connection and client, and the duration. The arguments are not logged.
- **Frontend (Pino browser):** buffered, sent every 10 s or on ERROR to `POST /api/logs` (authenticated, rate-limited, size-capped, schema-validated). Stored like backend logs with `origin=frontend`.
- **Message console (App settings → Show logs):** the API keeps its latest 1,000 lines in memory and gives them to `GET /api/logs/recent?after=<n>` (administrators: every line; others: the lines of their own requests). The web app shows them next to its own lines at the level the planner chose, so the server can be debugged from the browser. Entries below INFO stay in the browser.
- **Workers (Python `structlog`, Rust `tracing`):** JSON to stdout; s6 collects into the same file sink. A run's last entry (`run done`, `run failed`, `run cancelled`, `run stopped`) says how many seconds it ran; `run failed` also carries the error type and the traceback. The Python worker stores its WARN+ entries in `logs.entry` with `origin=worker` itself, through the `logs.append_worker` database function (the worker reaches the API only through the database, and the function lets it write nothing else).
- **Redaction:** a shared deny-list (tokens, passwords, `Authorization`, cookies, credential fields) applied in every sink; tests assert redaction.

## 7. Deployment architecture

### 7.1 Compose layout (planned, not yet code)

```yaml
# compose.yaml (sketch for review)
services:
  mobsimlab:
    image: ghcr.io/homlo-bike/mobsimlab:${MOBSIMLAB_VERSION}
    container_name: mobsimlab
    ports: ["8080:8080"]
    environment:
      MOBSIMLAB_PUBLIC_URL: ${MOBSIMLAB_PUBLIC_URL}
      MOBSIMLAB_SIM_WORKERS: "2"
      MOBSIMLAB_DB_HOST: mobsimlab-db
    secrets: [db_password, db_admin_password]   # db_admin_password: creates the roles and database on first start
    volumes: ["mobsimlab-data:/data"]
    depends_on: { postgres: { condition: service_healthy } }
    read_only: true
    tmpfs: ["/tmp"]
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    user: "10001:10001"
    healthcheck: { test: ["CMD", "/app/bin/healthcheck"], interval: 30s }
    deploy: { resources: { limits: { cpus: "6", memory: 24g } } }

  postgres:
    image: postgis/postgis:16-3.4
    container_name: postgres
    environment:
      POSTGRES_PASSWORD_FILE: /run/secrets/db_admin_password
    secrets: [db_admin_password]
    volumes: ["pgdata:/var/lib/postgresql/data"]
    # no host port published
    healthcheck: { test: ["CMD-SHELL", "pg_isready -U postgres"], interval: 10s }

secrets:   # created by `deploy/scripts/init-secrets` with a random value
  db_password:       { file: ./deploy/secrets/db_password }         # MobSimLab's three roles
  db_admin_password: { file: ./deploy/secrets/db_admin_password }   # PostgreSQL's superuser
  # master_key and session_secret: optional, used only when provided as Docker secrets

volumes: { pgdata: {}, mobsimlab-data: {} }
```

Rules:
- The app **refuses to start** if a secret is missing, too short, or equals a known example value. There are no default passwords.
- PostgreSQL is not published on the host. Three database roles: `mobsimlab_app` (API), `mobsimlab_worker` (restricted), `mobsimlab_migrator` (DDL, used only at start-up for migrations).
- Image is multi-stage: build stages for the SPA, NestJS, Rust wheel, LOOM; runtime on Debian slim with SUMO from the official Eclipse SUMO packages, Python venv, jlink JRE. Target size ≤ 2 GB (SUMO + JRE + GDAL dominate).
- Images are signed (cosign) and published with a CycloneDX SBOM.

### 7.2 Process model inside `mobsimlab`

```mermaid
flowchart TB
  S6["s6-overlay (PID 1)"] --> M["oneshot: migrate DB<br/>(migrator role)"]
  M --> API["longrun: api (node)"]
  M --> JB["longrun: jobs (node, nice 5): background jobs from pg-boss queues (ADR-0054)"]
  M --> WK["longrun: sim-worker × N (python)"]
  S6 --> LOG["longrun: log collector"]
  API -. spawns on demand .-> TR["tool-runner jobs<br/>(sandboxed child processes)"]
```

### 7.3 Environments

| Env | How |
|-----|-----|
| Development | `compose.dev.yaml` override: hot reload, Keycloak dev realm container, Mailpit, seeded test data |
| CI | Same image; integration tests against ephemeral Postgres; Playwright E2E |
| Production (self-hosted) | `compose.yaml` + operator's TLS proxy and OIDC provider |
| Demo | Public read-only instance with example projects, auto-registration off |

### 7.4 Backup and upgrade

- `scripts/backup` runs `pg_dump -Fc` and archives `/data/projects`. Restore is tested in CI.
- Upgrades: pull new image, restart. Migrations run once in the `migrate` step under an advisory lock. Project file migrations run lazily on open.
