# ADR-0048: Calculations run on the server, the page shows and plays

- Status: Accepted
- Date: 2026-12-02
- Deciders: product owner
- Related: ADR-0003 (deployment topology), ADR-0031 (street routing in the browser), ADR-0034 (journey planner),
  ADR-0036 (plugins), ADR-0038 (noise map), ADR-0041 (schematic layout in the browser)

## Context

The project's WebAssembly engines ran in the page, as Web Workers: railway build and publish, timetables and the
journey planner, noise, walk coverage, capacity, lanes, energy, depot layout, GTFS, cargo bike and the mode kits.
Plugin code also ran in a worker of the page. Large projects made the browser do heavy work. The server could not
see the progress or the errors of a calculation either. The product owner asked (2026-12-02): "No need to calculate
anything locally. All calculations can be performed on the server. Only views and plays can be performed on the
client."

## Decision

1. The API runs the same engine modules in Node worker threads, one thread per engine the page opens. A Vite SSR
   build (`apps/web/vite.compute.config.ts`) bundles them with their `.wasm` files into `apps/api/wasm/compute`.
   A small shim in each thread gives the module the `self` of a Web Worker and lets `fetch` read only its own
   `.wasm` files.
2. The page talks to an engine through an object that behaves like a Web Worker (`shell/serverWorker.ts`), over
   one Socket.IO connection per page at `/api/compute`. The engines' message protocols do not change. Typed arrays
   are wrapped with their type on the way (`shell/computeWire.ts`).
3. The one-call engines (energy, depot layout, GTFS, cargo bike, mode kits) share one server engine, `engines`.
   Their interfaces return a value or a promise, so test fakes stay synchronous.
4. Access: the connection needs a signed-in session with `projects.read`, from an allowed origin. The session is
   checked again every 5 minutes. A page may run at most 8 engines. An engine stops after 30 minutes idle, and all
   of a page's engines stop when it disconnects. Idle engines are ended sooner when more than eight per slot run,
   and those unused for 5 minutes when the API uses over 70% of its memory and more than two per slot run: the
   person with the most engines gives up the one unused the longest (2026-12-30).
5. Plugin code runs in the server's sandboxed tool runner (`POST /api/projects/:id/plugins/:pluginId/run`).
6. Kept in the page:
   - The static viewer, which has no server.
   - Tests.
   - The instant helpers that snap a point to a track or street while drawing, such as the railway editor and
     street line routing (ADR-0031). A round trip to the server would make drawing lag.

7. The Simulator's test replay is made on the server too (2026-12-14, product owner: "the simulation calculated on
   the server and played on the UI"). The `replay` engine (`features/capacity/replay.worker.ts`) runs the rail
   engine's replay, drives the street line vehicles as their vehicle can (`motion.ts`: each street's legal speed,
   speeding up and braking, curves, slopes from the ground heights the page fetches), checks the replay for jumps,
   vehicles off their route, speeds above the vehicle's top, collisions and vehicles that appear or vanish, fixes
   what it can (`replayFixes.ts`) and answers with the replay and what it found, which the page lists in Checks.
   It also runs the test's street lines together. Frames are 2 s apart. The static viewer has no server and shows
   no test replay.

## Alternatives considered

- **Rewrite each engine as a REST endpoint.** This would mean a new API and new tests for every engine, and the
  progress messages the engines already send would be lost. Rejected.
- **Run the engines in the Python worker or as separate services.** This would add a deployment and a queue for
  work that answers in seconds. Rejected.

## Consequences

- The browser does less work. Calculation load moves to the API host, which needs memory for the threads (each is
  limited to 4 GB of heap).
- A lost connection stops the calculations under way. The page reports this as an engine error.
- The API image carries the compute bundle. CI builds it (`build:compute`) and the Docker smoke test loads it.
- The map tiles that cargo bike and walk coverage need are still fetched by the browser and sent with the call.
- Plugin calculations do not report progress to the console yet.
