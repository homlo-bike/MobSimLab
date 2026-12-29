# ADR-0054: Background jobs run in a jobs process of their own

- Status: Accepted (product owner, 2026-12-23)
- Date: 2026-12-23
- Deciders: product owner
- Related: ADR-0003 (deployment topology), ADR-0023 (job queue in PostgreSQL with pg-boss), ADR-0035 (AI agents),
  ADR-0048 (calculations on the server)

## Context

The API is one Node.js process with one main thread. Every page request and every agent tool call runs on that
thread, and so do the background jobs that requests start:

- WorldPop and GHSL population imports (`population/layers.service.ts`, started in memory with no limit)
- OpenStreetMap and Copernicus GLO-30 imports, and the terrain tiles (`geodata/geodata.service.ts`, one at a time
  per lane)
- the area facts and the shared data counts (`projects/area-facts.ts`, `mslab/contents.ts`)
- loading a demand or road run's street tiles (`simulation/runs.service.ts`)

These jobs read, unpack and add up millions of values. On 23 Dec, on the Webtop, one population import that an
agent's `set_project_area` started held the API's thread for minutes. Simple lookups took 10 to 30 s, and agent
calls took up to 56 s, while PostgreSQL was idle. Pausing the loops (PR 913) lets requests in between, but while a
job runs it still takes most of the thread's time. The jobs share the API's pool of 10 database connections. They
are also lost when the API restarts, and are then marked failed.

The engines (ADR-0048), railway checks and walk analysis already run in worker threads, and simulations run in the
Python worker through pg-boss (ADR-0023). Background jobs are the part left on the API's thread.

## Decision

1. **A jobs process.** A second Node.js process, `jobs`, runs in the `mobsimlab` container as an s6 service, beside
   `api` and `worker`. There are still exactly two containers (ADR-0003; since 2026-12-29 the worker has a container
   of its own and the jobs process stays in `mobsimlab`). It is the same build as the API
   (`node dist/jobs.js`): a Nest application context with the services the jobs need and no HTTP server.
2. **pg-boss queues.** The API puts a job on a queue and returns at once. The job names only its row
   (`geo.import`, `geo.population_layer`, and so on), and the row stays the source of truth for status and
   progress, as it is now. Queues and their limits:

   | Queue | At once | One per | Retries |
   | --- | --- | --- | --- |
   | `population-import` | 1 | layer | the waits it has now (Overpass outages) |
   | `map-data-import` (OSM, GLO-30, terrain tiles) | 1 per lane, as now | import | none |
   | `area-facts`, `shared-data-count` | 2 | project | none |
   | `street-tiles` | 1 | run | none |
   | `project-area` (the automatic project area, `projects/area-keeper.ts`) | 2 | project | 2 |

   Opening and saving `.mslab` files stays as it is: the person waits for it, and its parsing already runs in the
   tool runner's child process.

3. **Per caller limits.** A person or agent connection may have at most 3 jobs queued or running on one queue.
   Beyond that, starting another is refused with a message saying how many are under way.
4. **Its own share of the machine.** The jobs process has its own database pool (5 connections), so it never
   takes the API's 10. Beside it are the queue clients' own small pools, as in the API: the jobs queues' (2), and,
   since street tiles moved, the simulation queue's (3) that queues a run once its tiles are in, plus one listening
   connection for the database's announcements. It runs at nice 5 with a 2 GB heap. `MOBSIMLAB_JOB_WORKERS` (1 to 8, default 1) sets how
   many jobs processes run, like `MOBSIMLAB_SIM_WORKERS`.
5. **Restarts.** A job left by a stopped jobs process is taken again once pg-boss sees it expired, instead of
   being marked failed. An API restart no longer touches running jobs.
6. **Agents that hang up.** A job started by an agent tool call keeps that call's id. A job that would save a
   change on the agent's behalf checks the caller-gone signal (PR 917) before it saves, and drops the change
   when the agent has gone. Imports are not dropped: an agent starts them to run on in the background.
7. **One queue per pull request**, in this order: population imports, map data imports, area facts and counts,
   street tiles. Until a queue has moved, its jobs run as they do now (with `inBackground`, outside
   the request that started them).

## Alternatives considered

- **A worker-thread pool in the API for the loops only.** Smaller, but the database work, the memory and the
  connections would stay in the API process, and the jobs would still end at an API restart. Kept for work that
  must answer within a request, as the engines and railway checks already do.
- **Run the jobs in the Python worker.** The import code is TypeScript and shared with the API's tests. Rewriting
  it in Python would double it.
- **More API processes behind a load balancer.** It spreads requests but not a job: one import still blocks
  every request its process holds, and the in-memory state of the engines and agent sessions would have to be
  shared.

## Consequences

- A heavy job can no longer slow a page or an agent call: it runs in another process, on another core, with its
  own connections.
- Jobs survive an API restart or update.
- The container needs memory for one more Node.js process (about 300 MB idle, at most 2 GB).
- `deploy/s6` gains a `jobs` service, and the Docker smoke test checks that it starts.
- The load test (Phase 3 of the plan) checks the result: 30 users and 8 agents with an import running, with page
  calls under 500 ms at p95.
