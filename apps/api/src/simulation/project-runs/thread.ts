/**
 * The worker-thread host of the project runs bundle (apps/api/src/simulation/project-runs.ts is the service): where
 * the bundle and its engines are, the thread script that loads them, and `buildInThread`, which runs one build in a
 * thread of its own and answers its data calls.
 */
import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { ServiceUnavailableException } from "@nestjs/common";
import { wasmDir } from "../../agents/wasm";
import { agentCall, CallerGoneError, callerGoneSignal } from "../../agents/agent-call";
import { cpuBudget } from "../../geodata/osm-tools";

/**
 * The Simulator tab's runs and the Tables tab's calculations as the page makes them, made on the server for agents
 * (MCP `start_road_run`, `start_calendar_run`, `start_demand_run` and the Tables tab tools): the code is the web app's own (apps/web/src/server/projectRuns.ts),
 * bundled for Node with the depot layout, rail design, journey planner, energy and GTFS engines into `<wasm dir>/project-runs` by
 * `vite build -c vite.runs.config.ts`. Each build runs in a worker thread
 * of its own, so the seconds a large network takes do not hold other requests. The data the page asks the API
 * for over HTTP (country figures, population, the buildings and places of a tile, terrain heights) the thread asks
 * this one for,
 * answered by the same services with the same project-kept figures, so an agent's run reads what the page reads.
 */

export const BUNDLE = "project-runs.mjs";

export const DEPOT = "depot_layout_wasm_bg.wasm";

export const RAIL = "rail_design_wasm_bg.wasm";

export const PLANNER = "journey_planner_wasm_bg.wasm";

export const ENERGY = "energy_wasm_bg.wasm";

export const GTFS = "gtfs_wasm_bg.wasm";

export const STREETS = "street_routing_wasm_bg.wasm";

export const GEOMETRY = "street_geometry_wasm_bg.wasm";

export const KITS = "mode_kits_wasm_bg.wasm";

export const NOISE = "noise_wasm_bg.wasm";

/** Longest one build may take, data included, before its thread is stopped. */
export const BUILD_TIMEOUT_MS = 5 * 60_000;

/** The page's data calls a build makes, by name. */
export type DataCall = (name: string, args: unknown[]) => Promise<unknown>;

export type FromThread =
  { call: number; name: string; args: unknown[] } | { done: unknown } | { error: string };

/** The thread: loads the bundle and the engine, builds, and asks for data by message. */
export const THREAD = `
const { parentPort, workerData } = require("node:worker_threads");
const { readFileSync } = require("node:fs");
const { gunzipSync } = require("node:zlib");
let next = 1;
const asked = new Map();
parentPort.on("message", (m) => {
  const w = asked.get(m.call);
  if (!w) return;
  asked.delete(m.call);
  if (m.error !== undefined) w.reject(new Error(m.error));
  else w.resolve(m.value);
});
const call = (name) => (...args) =>
  new Promise((resolve, reject) => {
    const id = next++;
    asked.set(id, { resolve, reject });
    parentPort.postMessage({ call: id, name, args });
  });
const api = {
  indicators: call("indicators"),
  population: call("population"),
  buildingTile: call("buildingTile"),
  placeTile: call("placeTile"),
  osmAreas: call("osmAreas"),
  countryAt: call("countryAt"),
  economy: call("economy"),
  heights: call("heights"),
  terrainTiles: call("terrainTiles"),
  terrainTilesKept: call("terrainTilesKept"),
  appraisal: call("appraisal"),
  water: call("water"),
  waterCrossings: call("waterCrossings"),
  profiles: call("profiles"),
  depths: call("depths"),
  populationGrid: call("populationGrid"),
  // A tile the API keeps comes packed, and is unpacked here instead of on the API's thread.
  streetTile: async (x, y) => {
    const t = await call("streetTile")(x, y);
    return t instanceof Uint8Array ? gunzipSync(t).toString("utf8") : t;
  },
  railArea: call("railArea"),
};
// An engine comes compiled (a WebAssembly.Module shared with the API's thread) or as the path of its file.
const engine = (e) => (typeof e === "string" ? readFileSync(e) : e);
(async () => {
  try {
    const m = await import(workerData.bundle);
    m.initEngines(
      engine(workerData.depot),
      engine(workerData.rail),
      engine(workerData.planner),
      engine(workerData.energy),
      engine(workerData.gtfs),
      engine(workerData.streets),
      engine(workerData.geometry),
      engine(workerData.kits),
      engine(workerData.noise),
    );
    const done = await m[workerData.fn](...workerData.args, api);
    parentPort.postMessage({ done });
  } catch (e) {
    parentPort.postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
})();
`;

/** Purpose: the folder with the bundle: `MOBSIMLAB_WASM_DIR/project-runs`, else apps/api/wasm/project-runs. */
export function projectRunsDir(): string {
  return join(wasmDir(), "project-runs");
}

/** Purpose: whether the bundle and its engine are there (tests ask). */
export function projectRunsBuilt(): boolean {
  return [BUNDLE, DEPOT, RAIL, PLANNER, ENERGY, GTFS, STREETS, GEOMETRY, KITS, NOISE].every((f) =>
    existsSync(join(projectRunsDir(), f)),
  );
}

/**
 * Purpose: run one build function of the bundle in a thread of its own.
 * Inputs: the function's name, its arguments (structured-cloneable), and the data calls it may make.
 * Output: what it returns. Throws when the bundle is missing, the build failed or took too long, or
 * {@link CallerGoneError} when the agent the build is for hung up (the thread is stopped).
 */
export async function buildInThread<T>(fn: string, args: unknown[], data: DataCall): Promise<T> {
  const dir = projectRunsDir();
  const bundle = join(dir, BUNDLE);
  if (!existsSync(bundle))
    throw new ServiceUnavailableException(
      `the run build for agents is missing (${bundle}); build it with pnpm --filter @mobsimlab/web build:runs`,
    );
  // An agent that hung up waits for nothing: no build starts for it, and one running stops with its change.
  const gone = callerGoneSignal();
  if (gone?.aborted) throw new CallerGoneError();
  const release = await buildTurn(agentCall()?.connectionId ?? "", gone);
  try {
    return await runBuild<T>(bundle, dir, fn, args, data, gone);
  } finally {
    release();
  }
}

/**
 * How many builds run at once: one core fewer than the server has, but at least 2 (so on 1 or 2 cores, every core). Each build is a thread that keeps a
 * core busy for seconds to minutes; nine agents' builds at once (Syria, 29 Dec: 200 to 570% CPU) left the API and
 * every page waiting, and each build slower. `MOBSIMLAB_AGENT_BUILDS` sets another number; tests set `slots`.
 */
export const buildSlots = {
  slots:
    Number(process.env.MOBSIMLAB_AGENT_BUILDS) > 0
      ? Number(process.env.MOBSIMLAB_AGENT_BUILDS)
      : Math.max(2, cpuBudget() - 1),
};

/** Builds running now, and the builds waiting for a turn by whose they are (agent connection, or "" for others). */
let running = 0;
const waiting = new Map<string, (() => void)[]>();

/**
 * Purpose: wait for a turn to build. Turns go round the agents that wait, one build each, so an agent that asks for
 * many builds at once waits behind its own and not in front of the others'.
 * Inputs: whose build it is; the signal that its agent hung up (it then stops waiting). Output: the function that
 * gives the turn back, called once the build ended. Throws {@link CallerGoneError} when the agent hung up first.
 */
export function buildTurn(owner: string, gone: AbortSignal | undefined): Promise<() => void> {
  let given = false;
  const release = () => {
    if (given) return;
    given = true;
    running -= 1;
    next();
  };
  if (running < buildSlots.slots && waiting.size === 0) {
    running += 1;
    return Promise.resolve(release);
  }
  return new Promise((resolve, reject) => {
    const start = () => {
      gone?.removeEventListener("abort", hungUp);
      running += 1;
      resolve(release);
    };
    const hungUp = () => {
      const queue = waiting.get(owner);
      const at = queue?.indexOf(start) ?? -1;
      if (queue && at >= 0) {
        queue.splice(at, 1);
        if (!queue.length) waiting.delete(owner);
      }
      reject(new CallerGoneError());
    };
    gone?.addEventListener("abort", hungUp, { once: true });
    const queue = waiting.get(owner);
    if (queue) queue.push(start);
    else waiting.set(owner, [start]);
  });
}

/**
 * Purpose: give free turns to the builds that wait. A page's build ("", such as a run started with Ridership)
 * goes first, since its request waits for it; then the first of the agent waiting longest, which then goes last.
 */
function next(): void {
  while (running < buildSlots.slots && waiting.size) {
    const page = waiting.get("");
    const [owner, queue] = page ? ["", page] : (waiting.entries().next().value as [string, (() => void)[]]);
    const start = queue.shift()!;
    waiting.delete(owner);
    // Back at the end of the round with what it still has waiting.
    if (queue.length) waiting.set(owner, queue);
    start();
  }
}

/** The engines compiled once for every build thread, by file, with the time the file was written. */
const compiled = new Map<string, { mtimeMs: number; module: Promise<WebAssembly.Module | null> }>();

/**
 * Purpose: an engine compiled once and shared by every build thread, or its file's path when it cannot be
 * compiled (the thread then reads and compiles it itself, as before). Each railway change of an agent runs in a
 * new thread: compiling the engine anew in each, every build started on the engine's quick first-tier code and
 * paid again for the optimised code V8 makes of what runs hot. The first build of the Syria railway in a thread
 * took 33–37 s, later ones in the same thread 15–21 s (SYR-B10). A compiled module given to a thread shares its
 * code, the optimised code too, with every thread given it. A file written since is compiled again.
 */
export async function engineModule(path: string): Promise<WebAssembly.Module | string> {
  let mtimeMs: number;
  try {
    mtimeMs = statSync(path).mtimeMs;
  } catch {
    return path;
  }
  let c = compiled.get(path);
  if (!c || c.mtimeMs !== mtimeMs) {
    c = {
      mtimeMs,
      module: readFile(path)
        .then((bytes) => WebAssembly.compile(bytes))
        .catch(() => null),
    };
    compiled.set(path, c);
  }
  return (await c.module) ?? path;
}

/** Purpose: the build itself, in a thread of its own (see {@link buildInThread}). */
async function runBuild<T>(
  bundle: string,
  dir: string,
  fn: string,
  args: unknown[],
  data: DataCall,
  gone: AbortSignal | undefined,
): Promise<T> {
  const [depot, rail, planner, energy, gtfs, streets, geometry, kits, noise] = await Promise.all(
    [DEPOT, RAIL, PLANNER, ENERGY, GTFS, STREETS, GEOMETRY, KITS, NOISE].map((f) =>
      engineModule(join(dir, f)),
    ),
  );
  if (gone?.aborted) throw new CallerGoneError();
  const t = new Worker(THREAD, {
    eval: true,
    workerData: {
      bundle: pathToFileURL(bundle).href,
      depot,
      rail,
      planner,
      energy,
      gtfs,
      streets,
      geometry,
      kits,
      noise,
      fn,
      args,
    },
  });
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (f: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      gone?.removeEventListener("abort", hungUp);
      void t.terminate();
      f();
    };
    const timer = setTimeout(
      () => finish(() => reject(new Error("building the run took too long and was stopped"))),
      BUILD_TIMEOUT_MS,
    );
    const hungUp = () => finish(() => reject(new CallerGoneError()));
    gone?.addEventListener("abort", hungUp);
    t.on("message", (m: FromThread) => {
      if ("call" in m)
        data(m.name, m.args).then(
          (value) => t.postMessage({ call: m.call, value }),
          (e: unknown) => t.postMessage({ call: m.call, error: e instanceof Error ? e.message : String(e) }),
        );
      else if ("done" in m) finish(() => resolve(m.done as T));
      else finish(() => reject(new Error(m.error)));
    });
    t.on("error", (e) => finish(() => reject(e)));
    t.on("exit", () => finish(() => reject(new Error("the run build stopped"))));
  });
}
