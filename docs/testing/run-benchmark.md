# Run benchmark: a full Run in Sim Lab, step by step

How long a full simulation (Sim Lab → Test → Run, scope "full") takes on the two large fixtures, where the time
goes, and the time each step should take. The script is `tools/sim-benchmark/run.sh`; this page has its results
of 28 Dec 2026.

## What it measures

A Run has two halves, and the benchmark times both on the same code the app runs:

1. **The page's half** (`tools/sim-benchmark/prepare.mjs`), before anything is sent: the Tables tab's figures
   (Run first works the tabs out), each day type's rail service, the drawn railway with its level crossings and
   the calendar plan (`calendarRun`), and the street lines' scenario of the two street peaks (`roadRun`). It runs
   the project runs bundle (`apps/web/src/server/projectRuns.ts`, the code agents' runs use), offline: flat
   ground, one country, 2,000 people per area, no buildings, places or street tiles.
2. **The worker's half** (`tools/sim-benchmark/run.py`): the simulation the page sent, through
   `run_simulation` (`worker/src/mobsim_worker/jobs/simulation.py`) with the Rust kernels, as `runner.py` runs
   it, without the database. Each progress report is turned into the JSON the worker writes to the run's row,
   so its size and cost are counted.

Fixtures: the Syria N1 railway (`apps/web/test/fixtures/syria-n1`: 30 tracks, 6 service lines, a 1.3 MB
topology) and the Damascus example (`examples/projects/damascus-tram-and-bus-network.mslab`: 5 rail lines, 8
street lines). Checks as the Test tab has them on by default, except Ridership (it needs the instance's zones and
population) and the street peaks (they need SUMO and the instance's street tiles); both are left out of the
worker's half.

Machine: the 4-core, 16 GB cloud container of this thread. Times on other machines differ; compare runs on one
machine.

## How to run it

```sh
# once: the WebAssembly engines and the runs bundle, and the worker with its Rust kernels
for s in street-routing street-geometry rail-design rail-sim journey-planner mode-kits noise energy gtfs \
  cargo-bike depot-layout; do tools/wasm/build-$s.sh; done
pnpm --filter @mobsimlab/web build:runs
(cd worker && uv sync --frozen && uv pip install "maturin>=1.9,<2" \
  && uv run --no-sync maturin develop --release -m ../crates/mobsim-py/Cargo.toml)

tools/sim-benchmark/run.sh /tmp/run-bench            # both fixtures
tools/sim-benchmark/run.sh /tmp/run-bench damascus   # one
```

It writes `<fixture>.prepare.json` and `<fixture>.run.json`: each step's time, the request and result sizes,
the progress reports, and a digest of the result and of each saved part, so a speed fix can be checked to give
the same result.

## Results

### Before and after (seconds)

| Step                                        | Syria N1 before | Syria N1 after | Damascus before | Damascus after |
| ------------------------------------------- | --------------: | -------------: | --------------: | -------------: |
| Page: Tables tab figures                    |              66 |             63 |              19 |             19 |
| Page: rail service, drawn railway, plan     |             140 |             71 |              62 |             26 |
| Page: street peaks' scenario                |               – |              – |               3 |              3 |
| **Page half**                               |         **206** |        **134** |          **85** |         **48** |
| Worker: Calendar                            |             302 |            246 |              87 |             90 |
| Worker: Movement, all four day types        |             202 |             46 |              98 |             18 |
| Worker: Capacity, four periods              |             445 |            359 |             812 |            656 |
| **Worker half**                             |         **949** |        **651** |         **997** |        **763** |
| **Whole Run**                               |  **1,155 (19 min)** | **785 (13 min)** | **1,082 (18 min)** | **811 (13.5 min)** |

The "before" worker runs shared the machine for part of their time with profiling runs, so their Capacity and
Calendar times are a little high; the Movement and page times are not affected that way (their saving is work no
longer done). The worker's results are the same before and after: the kernel's period run, a sweep point and a
replay give byte-identical output with the old and the new path search, and the saved movement parts are the
same bytes as before.

Progress reports cost nothing that matters: 55 (Syria) and 103 (Damascus) reports, at most 414 KB of JSON each,
0.3 s of JSON in all.

### Where the time went, and what changed

1. **The page planned the same service again for every day type.** On the server (and wherever the page plans on
   its own engine), `CachedDesigner.publishLines` kept a plan per day type, so a weekday, Saturday, Sunday and
   holiday with the same lines were planned four times, 25 s each on Syria N1. The page's Web Worker path already
   shared one plan among them (`sharedPlan`); the engine's own path now does too
   (`apps/web/src/features/railways/designerCache.ts`).
2. **The worker ran the same day's movement once per day type.** Day types with the same lines over the same
   service day move the same way; the Movement step now runs the replay once and saves it under each day type's
   part (`jobs/simulation.py`). Syria N1 went from 4 × 50 s to 46 s, Damascus from 4 × 25 s to 18 s.
3. **The timetable planner's path search** kept its states in B-trees, which were a large share of each plan in
   the profiles; it now uses a hash map and works out each route's extra cost once
   (`crates/rail-plan/src/path.rs`). The plans are the same; the gain is about 5%.

## Time targets

Targets for each step on a 4-core machine like this one, so a Run of a network the size of these fixtures is
done within about 10 minutes and the page answers in under a minute after Run.

| Step                                | Target                     | Syria N1 now | Damascus now | Met |
| ----------------------------------- | -------------------------- | -----------: | -----------: | --- |
| Page half, before the run is sent   | 60 s                       |          134 |           48 | Damascus only |
| Worker: Calendar                    | 120 s                      |          246 |           90 | Damascus only |
| Worker: Movement, all day types     | 60 s                       |           46 |           18 | yes |
| Worker: Capacity, per period        | 120 s                      |   22 to 146 |   129 to 189 | no |
| Progress reports, per report        | 1 MB of JSON               |       0.1 MB |       0.4 MB | yes |
| Whole Run                           | 10 min                     |       13 min |     13.5 min | no |

### What is left, for the next fixes

- **Page: the weekday is still planned three times on Syria N1** (Tables 58 s, the day types 22 s, the "lines
  that cannot run" notes 40 s). The last one plans the weekday again on the railway built with its streets under
  it (the level crossings), only to list the lines that cannot run. Reading those notes from the Tables plan would
  save 40 s, but the street build could in principle let a line run that the plain build does not, so it needs a
  decision; `features/capacity/drawn.ts` is the place. The Tables plan and the day types' plan differ in their
  options (`max_idle_s`, `max_overtake_wait_s`), so they cannot share. In the browser, plans kept with the
  project usually answer the Tables part, so the page's Run is quicker than this cold run there.
- **Capacity is most of the worker's time.** Each frequency tried is one plan (about 1.5 s) and nine simulated
  runs (the clean run and 8 stability runs, about 4.4 s each on one core), run side by side on the cores. On 4
  cores the nine runs take three rounds and leave cores idle in the last. Two checks at once
  (`parallel.checks_at_once`, now one per three cores) made the Damascus morning peak 13% faster (174 s to
  152 s) with the same result; four at once was slower (192 s). Changing the share is a one-line change in
  `worker/src/mobsim_worker/jobs/parallel.py` but should be measured on the production server's core count
  first. The simulated run itself (`rail-sim` `run_kernel`) is the next place to profile.
- **Calendar on Syria N1** runs three whole service days (ordinary, hot and very hot), each one plan and nine
  runs over 19.5 hours of service, one after another on 4 cores. Like Capacity, two at once would fill the cores
  better.
- **Steps run one after another.** The calendar days, the day types' movements and the capacity periods do not
  depend on each other; running them in one pool would fill the cores during each step's single-threaded plan.
  That changes how progress, pause and resume work step by step, so it is a larger change.
- **Not measured here:** the Ridership step (the demand model, which needs the instance's zones), the street
  peaks (SUMO and street tiles), the API saving the run and its parts in Postgres, and the page reading the replay
  back. Those need a running instance; the road run files are being refactored, so their timing waits for that.
