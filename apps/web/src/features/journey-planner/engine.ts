import { startEngine } from "../../shell/serverWorker";
import type {
  PlannerEngine,
  PlannerLoader,
  NetworkSummary,
  Plan,
  ProfilePoint,
  Reach,
  ReachLoader,
} from "./types";
import { awayCalls, canRunAway } from "../../shell/awayCalls";

let wasmModule: Promise<typeof import("../../wasm/journey-planner/journey_planner_wasm.js")> | null = null;

/** Purpose: load and instantiate the WebAssembly module once. */
function initWasm() {
  wasmModule ??= import("../../wasm/journey-planner/journey_planner_wasm.js").then(async (wasm) => {
    await wasm.default();
    return wasm;
  });
  return wasmModule;
}

/**
 * Purpose: compile a published timetable with the journey-planner WebAssembly module. It is compiled and asked
 * in a Web Worker (journeyPlanner.worker.ts) where the browser has them, so a city-wide network does not hold
 * the page; `dispose` ends the worker.
 * Dependencies: apps/web/src/wasm/journey-planner, built by tools/wasm/build-journey-planner.sh.
 */
export const loadWasmPlanner: PlannerLoader = async (timetable, settings) => {
  if (canRunAway()) {
    const away = awayCalls(
      // On the server (shell/serverWorker.ts); in the page only in the static viewer.
      startEngine(
        "journey-planner",
        () => new Worker(new URL("./journeyPlanner.worker.ts", import.meta.url), { type: "module" }),
      ),
      "the journey planner stopped",
      "journeyPlanner",
    );
    const json = async <T>(method: string, ...args: unknown[]) =>
      JSON.parse(await away.call<string>(method, ...args)) as T;
    try {
      await away.call("compile", JSON.stringify(timetable), JSON.stringify(settings));
    } catch (err) {
      away.end();
      throw err;
    }
    return {
      summary: () => json<NetworkSummary>("summary"),
      plan: (q) => json<Plan>("plan", JSON.stringify(q)),
      profile: (q) => json<ProfilePoint[]>("profile", JSON.stringify(q)),
      planWithWalks: (q, w) => json<Plan>("planWithWalks", JSON.stringify(q), JSON.stringify(w)),
      profileWithWalks: (q, w) =>
        json<ProfilePoint[]>("profileWithWalks", JSON.stringify(q), JSON.stringify(w)),
      dispose: () => away.end(),
    } satisfies PlannerEngine;
  }
  const wasm = await initWasm();
  const p = new wasm.JourneyPlanner(JSON.stringify(timetable), JSON.stringify(settings));
  const engine: PlannerEngine = {
    summary: () => JSON.parse(p.summary()) as NetworkSummary,
    plan: (q) => JSON.parse(p.plan(JSON.stringify(q))) as Plan,
    profile: (q) => JSON.parse(p.profile(JSON.stringify(q))) as ProfilePoint[],
    planWithWalks: (q, w) => JSON.parse(p.plan_with_walks(JSON.stringify(q), JSON.stringify(w))) as Plan,
    profileWithWalks: (q, w) =>
      JSON.parse(p.profile_with_walks(JSON.stringify(q), JSON.stringify(w))) as ProfilePoint[],
    dispose: () => p.free(),
  };
  return engine;
};

/**
 * Purpose: compile a published timetable for reach questions (earliest arrival at every stop), used by the
 * benefit tables' accessibility. In a Web Worker where the browser has them (as `loadWasmPlanner`), so the
 * scenarios of a city-wide network do not hold the page.
 */
export const loadWasmReach: ReachLoader = async (timetable, settings) => {
  if (canRunAway()) {
    const away = awayCalls(
      // On the server (shell/serverWorker.ts); in the page only in the static viewer.
      startEngine(
        "journey-planner",
        () => new Worker(new URL("./journeyPlanner.worker.ts", import.meta.url), { type: "module" }),
      ),
      "the journey planner stopped",
      "journeyPlanner",
    );
    try {
      await away.call("compile", JSON.stringify(timetable), JSON.stringify(settings));
    } catch (err) {
      away.end();
      throw err;
    }
    return {
      // Not asked of a worker: every question goes through `reachMany`.
      reach: () => {
        throw new Error("ask reachMany");
      },
      stopIds: () => away.call<string[]>("stopIds"),
      reachMany: ([lon, lat], t0s) => away.call<Float64Array[]>("reachMany", lon, lat, [...t0s]),
      dispose: () => away.end(),
    };
  }
  const wasm = await initWasm();
  const p = new wasm.JourneyPlanner(JSON.stringify(timetable), JSON.stringify(settings));
  return {
    reach: ([lon, lat], t0) => JSON.parse(p.reach(lon, lat, Math.round(t0))) as Reach,
    stopIds: () => p.stop_ids(),
    reachTimes: ([lon, lat], t0) => p.reach_times(lon, lat, Math.round(t0)),
    dispose: () => p.free(),
  };
};
