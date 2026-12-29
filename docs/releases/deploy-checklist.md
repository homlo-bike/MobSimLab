# Deploy checklist: the one-Run release

For the first release after `v2026.12.12` (25 Dec 2026) that holds the one-Run workflow: **Run simulation** in Sim Lab plans the timetable, works out the Tables, Timetables and Schematic and runs the simulation; Calculate, Recalculate and Publish timetable are gone; each simulation keeps a run record; the Tables tab names the run its ridership comes from. Copy this file into the release's notes or an issue and tick it as you go.

**Date:** \_\_\_\_ | **Deployer:** \_\_\_\_ | **Release tag:** `v____` | **Previous tag:** `v2026.12.12`

## Before the deploy

### Code and checks

- [ ] Every pull request of the release is merged to `main` and was reviewed by a separate review thread (the `code-reviewed` label).
- [ ] CI on the release commit is green: DCO sign-off, workflow lint, Web and API (lint, typecheck, tests, build), screenshots, Worker (ruff, mypy, pytest), assumption library.
- [ ] No pull request of the release touches a file whose refactoring is still open, or it was merged after that refactoring.
- [ ] `bug-log/open-bugs.md` (project files) has no open bug marked critical for the paths below.
- [ ] A fresh security and dependency audit of the release commit is done (`pnpm audit`, `cargo audit`, `pip-audit`), as the before-first-release checklist asks.

### Database

- [ ] The migrations since `v2026.12.12` are known: `0062_project_auto_area.sql` (new columns on `project.project` with defaults, and a partial index), `0063_live_area.sql` (a trigger that announces area changes) and `0064_osm_tiles.sql` (a new table `geo.osm_tile`, and on each `geo.osm_*` table an index on import and object in place of the index on import alone, which it also serves) and `0065_dem_tile_freed.sql` (a nullable column on `geo.dem_tile`, added without a rewrite). All four keep what the previous image reads, so it still runs on the migrated database. 0064 builds ten indexes, and a migration in the image must end within about 105 seconds. On an instance holding country-sized imports, count the rows first (`SELECT sum(n_live_tup) FROM pg_stat_user_tables WHERE schemaname = 'geo' AND relname LIKE 'osm_%'`). Over about 20 million, raise `MOBSIMLAB_MIGRATE_TIMEOUT_S` and `S6_CMD_WAIT_FOR_SERVICES_MAXTIME` (milliseconds) together for this update, as the migration's own error says; a migration that runs out of time is rolled back and the previous image keeps running.
- [ ] CI's API integration tests passed on the release commit (they start from an empty database and apply every migration).
- [ ] There is room on the disk for one more backup (`data/backups`, `MOBSIMLAB_KEEP_BACKUPS`, 10 by default).

### Data that changes meaning

- [ ] Projects with a rail timetable saved by the old **Publish timetable**: the railway tool's Service lines panel shows it as of an older drawing until the next Run. Nothing is lost; tell users to press Run once.
- [ ] Simulations started before the run record: their **Run record** has only the run, its scenario and its steps, with a `note` that says so.
- [ ] Projects whose results were worked out by the old Calculate stay shown; once anything changes, the out-of-date line points to **Open Sim Lab** instead of Recalculate.
- [ ] The release notes `docs/releases/<version>.md` exist for the tag and describe the change in plain words (one Run, no Calculate or Publish, run record, Tables names its run), with a link to [Sim Lab](../user/simulator.md) and [Where the ridership comes from](../user/network-tables.md#where-the-ridership-comes-from).

### Rollback plan

- [ ] The previous image is still on the server (`docker image ls mobsimlab`; `deploy/scripts/update` keeps the newest 5).
- [ ] The way back is clear: `deploy/scripts/update v2026.12.12` switches back to the previous release. The database stays migrated, which that release can run on. Restoring the backup (`pg_restore` of `data/backups/mobsimlab-before-<ref>-<commit>-<time>.dump`) is needed only if data was damaged, and loses what users saved since.

### People

- [ ] Users of the instance know when it is updated and that open pages reload. Running simulations keep going in the worker; a run cut by the restart is marked failed and can be resumed or run again.

## The deploy

- [ ] On the server, from the folder with `compose.yaml` and `.env`: `nohup deploy/scripts/update v<tag> >/dev/null 2>&1 &`, then follow the log with `tail -f "$(ls -t data/updates/*.log | head -1)"`.
- [ ] The log says **Backing up: …** before the switch, and the script checked the backup can be read. The script backs up only when the commit brings migrations the running image lacks, or the newest backup is older than `MOBSIMLAB_BACKUP_EVERY_HOURS`: an instance already on a `main` build with 0062 and 0063 gets no backup. If the log says **No backup this time**, make one by hand first (`MOBSIMLAB_BACKUP_EVERY_HOURS=0 deploy/scripts/update v<tag>` backs up before every update).
- [ ] `data/updates/status` says the update finished; the script checked the container is healthy (`/api/health`) and runs the new commit and version. If the health check or version check failed, the script has put the previous image back: stop here and read the log.
- [ ] **About** in the app shows the new version.

## Smoke test of the one-Run workflow

As an Owner or Editor, on a copy of a real project (for example `examples/projects/damascus-tram-and-bus-network.mslab`, and a large one such as the Syria national rail project):

- [ ] The railway tool has **Check network** and no Publish timetable button. Tables, Schematic and Project preferences → Saved project files have no Calculate or Recalculate.
- [ ] Sim Lab → **Test the system** → **Full simulation** with **Ridership estimates** → **Run simulation**: the console says **Timetable saved: N trips**, the calculation's progress bar runs with Cancel, and the simulation's steps follow with Pause and Stop until **Simulation complete**.
- [ ] The journey planner rides the new trains, and the railway tool's Service lines panel shows the run's timetable and the time-distance graph.
- [ ] Tables says **Ridership from the full simulation of …** with the run's finish time.
- [ ] With two complete full simulations, **Show in Tables** on the older one makes Tables say **chosen in Sim Lab (not the newest)**; choosing the newest again goes back.
- [ ] Change the drawing: the bottom line says the project has changed since the full simulation, with **Open Sim Lab**.
- [ ] **Run record** under the finished run downloads `run-record-<id>.json` with the app version, drawings, settings and changed assumptions.
- [ ] A new scenario with no run: Tables says **No full simulation of … yet** with **Open Sim Lab**.
- [ ] As a Viewer: no Run button, no Show in Tables, the Run record still downloads.
- [ ] An agent with project:read: `get_benefit_tables` answers with `ridership_run` naming the run.
- [ ] One period run: it plans and saves the timetable but does not become the Tables' source.

## After the deploy

- [ ] Watch for 30 minutes: `docker compose logs -f mobsimlab mobsimlab-worker` shows no repeated errors, the worker picks up runs (no simulation stuck in Waiting with a free worker), and each container's memory stays under its limit (`MOBSIMLAB_MEMORY`, `MOBSIMLAB_WORKER_MEMORY`).
- [ ] A full Run of the larger project takes about as long as before the release (the benchmark thread sets the targets per step).
- [ ] The release page on GitHub shows the notes; the image `ghcr.io/homlo-bike/mobsimlab:<version>` and the static viewer were published by the release workflows.
- [ ] Old backups and images beyond the kept count were removed by the script, and the disk has room.
- [ ] Open bugs found in the smoke test are in `bug-log/open-bugs.md`.

## Roll back when

- `/api/health` does not answer, or the container restarts more than once in the first 30 minutes.
- **Run simulation** fails for a project that ran on the previous release, or the timetable is not saved.
- The Tables tab shows no figures, or figures that do not match the run it names.
- A project fails to open, or saving the drawing fails.
- Errors in the log repeat for every request of a common page.

For anything smaller, fix forward with a new pull request.
