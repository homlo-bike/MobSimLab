# ADR-0003: Exactly two containers; simulation runs as supervised processes inside `mobsimlab`

- Status: Accepted (product owner, 2026-10-27); amended 2026-12-29 (the simulation worker has a container of its own, see "Amendment" below)
- Date: 2026-10-27
- Related: C-01, NFR-REL-01, NFR-OPS-01

## Context

The brief requires Docker Compose with two services, `mobsimlab` (all application parts) and `postgres`, port 8080. The product owner confirmed: keep exactly two containers, with simulation running in the backend (or frontend). Simulation is CPU and memory heavy and long-running; the API must stay responsive.

## Decision

- Exactly two services: `mobsimlab` (port 8080) and `postgres`. No third container.
- Simulation runs on the **backend side, inside `mobsimlab`**. The browser only renders results and playback; it does not run simulations (a browser tab cannot run SUMO, and results must be shared and reproducible).
- Inside `mobsimlab`, **s6-overlay** is PID 1 and supervises: a one-shot migration step, the `api` process (NestJS, serves SPA and API on 8080), N `sim-worker` processes (`MOBSIMLAB_SIM_WORKERS`, default 2), and a log collector. Batch tools (`netconvert`, `osmium`, `osm2pgsql`, GTFS Validator, LOOM) are spawned on demand by the `tool-runner` in sandboxed child processes.
- API and workers communicate via PostgreSQL (pg-boss jobs, results) and a Unix domain socket for live frames.
- Larger installs scale vertically: more CPU/RAM for the container and more worker processes.

## Alternatives considered

| Option | Why not |
|--------|---------|
| One process (NestJS calls SUMO in-process) | Crash and CPU isolation impossible |
| Simulation in the browser | Cannot run SUMO or the rail kernel at scale; results not shareable or reproducible across users |
| Optional third worker container | Rejected by product owner |
| Kubernetes-first | Overkill for the target audience |

## Consequences

- Image is larger (SUMO, Python, JRE, GDAL); target ≤ 2 GB.
- s6 service definitions and health checks per process; container health = all longruns healthy.
- A worker crash fails only its run; the API keeps serving.

## Amendment (2026-12-29): the simulation worker has a container of its own

Approved by the product owner on 2026-12-29, after the assessment of running MobSimLab as several instances.

**Context.** The API, the jobs process (ADR-0054) and the simulation worker ran in the one `mobsimlab` container,
under one CPU and memory limit (`MOBSIMLAB_CPUS`, default 4, and `MOBSIMLAB_MEMORY`, default 8 GB). `nice` gave the
API the CPU first, but the memory was shared: a large run could take the container to its limit, and the API was
then stopped with it, so the pages and the agents stopped too. The worker already talks to the API only through the
database (the pg-boss run queue, the run rows and their announcements) and keeps only its checkpoints in `/data`.

**Decision.**

- Three services: `mobsimlab` (port 8080: the pages, the API, the jobs process and the migrations), `mobsimlab-worker`
  (the simulation worker) and `postgres`.
- **One image.** `mobsimlab-worker` runs the same image as `mobsimlab`, with `/app/venv/bin/mobsim-worker` as its
  entry point instead of s6, Docker's `init` to reap the programs a run starts, and `restart: unless-stopped`. The
  worker starts and watches its own processes (`MOBSIMLAB_SIM_WORKERS`), as before.
- **Its own share of the computer.** `MOBSIMLAB_WORKER_CPUS` (default 4), `MOBSIMLAB_WORKER_MEMORY` (default 8 GB) and
  `MOBSIMLAB_WORKER_TMP_SIZE` (default 4 GB), and half the CPU weight of `mobsimlab`, so the app still gets the CPU
  first when the computer is busy. `MOBSIMLAB_CPUS` and `MOBSIMLAB_MEMORY` now apply to the app alone.
- `mobsimlab` sets `MOBSIMLAB_RUN_WORKER=false`, and its s6 `worker` service then only waits. Without that setting
  (an older `compose.yaml`, or the image run on its own) the worker runs inside `mobsimlab` as before. An image from
  before this change, run with the new `compose.yaml` (a rollback), runs the worker in both containers: they share
  the run queue safely, since `SKIP LOCKED` gives each run to one of them.
- `mobsimlab-worker` starts after `mobsimlab` has started, not after it is healthy, so a `mobsimlab` that refuses to
  start does not hold it. Until the roles exist the worker tries again on its own, and it takes no run until every
  migration its image comes with is in `meta.migration` (migration 0071 lets it read that table), so a new worker
  never runs on the old schema after an update. It shares the `mobsimlab-data` volume for its checkpoints.
- `deploy/scripts/update` stops the worker, switches `mobsimlab` to the new image, and once it is healthy (the
  migrations applied) starts the worker on the same image and checks that it keeps running and has a database
  session. A rollback puts both back.

**Alternatives considered.** A separate worker image would make the image smaller but needs a second build, release
and version to keep in step; one image keeps the update and the release as they are. A role switch in s6 for the
worker container (starting the worker through the same supervisor) keeps the image's health check out of step: the
check asks the API, which does not run there.

**Consequences.**

- A long or large run can no longer slow down or stop the pages and the agents: on a 10-core computer, for example,
  4 cores for the app and 6 for the worker.
- The container's limits are now two pairs; together they should stay within what the computer has.
- `docker compose ps` shows the worker's state (running or restarting); it has no health check of its own.
- The jobs process stays in `mobsimlab`.
