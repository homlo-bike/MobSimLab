/**
 * The worker-thread host of the project runs bundle (apps/api/src/simulation/project-runs.ts is the service): where
 * the bundle and its engines are, the thread script that loads them, and `buildInThread`, which runs one build in a
 * thread of its own and answers its data calls.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { ServiceUnavailableException } from "@nestjs/common";
import { wasmDir } from "../../agents/wasm";
import { CallerGoneError, callerGoneSignal } from "../../agents/agent-call";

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
  appraisal: call("appraisal"),
  water: call("water"),
  waterCrossings: call("waterCrossings"),
  profiles: call("profiles"),
  depths: call("depths"),
  populationGrid: call("populationGrid"),
  streetTile: call("streetTile"),
  railArea: call("railArea"),
};
(async () => {
  try {
    const m = await import(workerData.bundle);
    m.initEngines(
      readFileSync(workerData.depot),
      readFileSync(workerData.rail),
      readFileSync(workerData.planner),
      readFileSync(workerData.energy),
      readFileSync(workerData.gtfs),
      readFileSync(workerData.streets),
      readFileSync(workerData.geometry),
      readFileSync(workerData.kits),
      readFileSync(workerData.noise),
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
export function buildInThread<T>(fn: string, args: unknown[], data: DataCall): Promise<T> {
  const dir = projectRunsDir();
  const bundle = join(dir, BUNDLE);
  if (!existsSync(bundle))
    throw new ServiceUnavailableException(
      `the run build for agents is missing (${bundle}); build it with pnpm --filter @mobsimlab/web build:runs`,
    );
  // An agent that hung up waits for nothing: no build starts for it, and one running stops with its change.
  const gone = callerGoneSignal();
  if (gone?.aborted) return Promise.reject(new CallerGoneError());
  const t = new Worker(THREAD, {
    eval: true,
    workerData: {
      bundle: pathToFileURL(bundle).href,
      depot: join(dir, DEPOT),
      rail: join(dir, RAIL),
      planner: join(dir, PLANNER),
      energy: join(dir, ENERGY),
      gtfs: join(dir, GTFS),
      streets: join(dir, STREETS),
      geometry: join(dir, GEOMETRY),
      kits: join(dir, KITS),
      noise: join(dir, NOISE),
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
