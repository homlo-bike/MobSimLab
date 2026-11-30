import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { Worker } from "node:worker_threads";

/**
 * The Rust kernels the agent tools use, compiled to WebAssembly for Node by `tools/wasm/build-api.sh`
 * (street routing, walk analysis, journey planner). The same code runs in the browser and the worker.
 *
 * Street routing, walk analysis and the journey planner run in a worker thread of their own (code review P1): a
 * coverage or PTAL analysis of a large area takes seconds, and on the main thread every other request of the
 * API would wait for it. The objects stay in that thread; the API holds a handle to each (`Remote`), whose
 * methods answer with a promise. The GTFS export is quick and stays on the main thread.
 */

/** Walk network analysis (crates/street-routing `walk`). Every method takes and returns JSON. */
export interface WalkAnalysisWasm {
  add_osm(xml: string): void;
  build(): void;
  ready(): boolean;
  coverage(requestJson: string): string;
  catchment(stopsJson: string, maxMinutes: number, settingsJson: string): string;
  spacing(requestJson: string): string;
  suggest_stops(requestJson: string): string;
  /** `walk` (default) or `cycle`; call before `build`. */
  set_profile(profile: string): void;
  ptal(requestJson: string): string;
  reach_counts(requestJson: string): string;
  matrix(requestJson: string): string;
  free(): void;
}

/** Street line router (crates/street-routing `line`), as the street line editor uses it. */
export interface StreetLineEditorWasm {
  add_osm(xml: string): void;
  rebuild(): string;
  insert_point(seq: number, lon: number, lat: number, kind: string): string;
  set_name(id: number, name: string): string;
  set_settings(profileJson: string, rulesJson: string): string;
  view(): string;
  free(): void;
}

/** Journey planner (crates/journey-planner) over a published timetable. */
export interface JourneyPlannerWasm {
  plan(queryJson: string): string;
  /** JSON `{stop_ids, arrive_s}`: earliest arrival at every stop leaving [lon, lat] at t0. */
  reach(lon: number, lat: number, t0: number): string;
  summary(): string;
  free(): void;
}

/** GTFS exporter (crates/gtfs, the GTFS plugin's code): published timetable → GTFS text files. */
interface GtfsModule {
  /** JSON `gtfs::ExportInput` → JSON file name → text. */
  export_gtfs(inputJson: string): string;
}

/** The modules were not built. */
export class WasmMissingError extends Error {}

/** Purpose: the folder with the built modules: `MOBSIMLAB_WASM_DIR`, else `apps/api/wasm`. */
export function wasmDir(): string {
  if (process.env.MOBSIMLAB_WASM_DIR) return process.env.MOBSIMLAB_WASM_DIR;
  // src/agents/wasm.ts and dist/agents/wasm.js are both two levels below apps/api.
  return join(__dirname, "..", "..", "wasm");
}

const MODULES = {
  "street-routing": "street_routing_wasm.js",
  "journey-planner": "journey_planner_wasm.js",
  gtfs: "gtfs_wasm.js",
} as const;
type ModuleName = keyof typeof MODULES;

/** Purpose: the path of a built module. Throws WasmMissingError when it was not built. */
function modulePath(name: ModuleName): string {
  const path = join(wasmDir(), name, MODULES[name]);
  if (!existsSync(path)) {
    throw new WasmMissingError(
      `The ${name} WebAssembly module is missing (${path}). Build it with tools/wasm/build-api.sh.`,
    );
  }
  return path;
}

const cache = new Map<string, unknown>();

/** Purpose: load the GTFS module on the main thread (once). Throws WasmMissingError. */
export function gtfs(): GtfsModule {
  const hit = cache.get("gtfs");
  if (hit) return hit as GtfsModule;
  const mod = createRequire(__filename)(modulePath("gtfs")) as GtfsModule;
  cache.set("gtfs", mod);
  return mod;
}

/**
 * An object that lives in the analysis thread: the same methods, each answering with a promise. `free` lets
 * the thread drop the object and answers nothing.
 */
export type Remote<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => infer R
    ? K extends "free"
      ? () => void
      : (...args: A) => Promise<R>
    : never;
};

/** The analysis thread: it loads the modules it is asked for and keeps the objects made from them by ID. */
const THREAD = `
const { parentPort } = require("node:worker_threads");
const mods = new Map();
const objects = new Map();
const mod = (path) => {
  if (!mods.has(path)) mods.set(path, require(path));
  return mods.get(path);
};
parentPort.on("message", (m) => {
  try {
    let result;
    if (m.op === "new") objects.set(m.id, new (mod(m.path)[m.cls])(...m.args));
    else if (m.op === "static") result = mod(m.path)[m.cls][m.method](...m.args);
    else if (m.op === "free") {
      const o = objects.get(m.id);
      objects.delete(m.id);
      if (o) o.free();
    } else {
      const o = objects.get(m.id);
      if (!o) throw new Error("the analysis object is gone");
      result = o[m.method](...m.args);
    }
    parentPort.postMessage({ seq: m.seq, result });
  } catch (e) {
    parentPort.postMessage({ seq: m.seq, error: e instanceof Error ? e.message : String(e) });
  }
});
`;

/** Longest one call may take before the thread is stopped (a runaway analysis must not hold the others). */
const CALL_TIMEOUT_MS = 5 * 60_000;

type Call =
  | { op: "new"; path: string; cls: string; id: number; args: unknown[] }
  | { op: "static"; path: string; cls: string; method: string; args: unknown[] }
  | { op: "call"; id: number; method: string; args: unknown[] }
  | { op: "free"; id: number };

interface Waiting {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

let thread: Worker | null = null;
let nextSeq = 1;
let nextId = 1;
let generation = 0;
/** Calls sent and not yet answered, in the order the thread works through them. */
const waiting = new Map<number, Waiting>();
let watchdog: NodeJS.Timeout | null = null;

/** Purpose: the thread stopped (it failed, or a call took too long): every waiting call fails. */
function stopped(why: string) {
  if (watchdog) clearTimeout(watchdog);
  watchdog = null;
  thread = null;
  generation++;
  const all = [...waiting.values()];
  waiting.clear();
  for (const w of all) w.reject(new Error(why));
}

/** Purpose: time the call the thread is working on now (the oldest waiting one). */
function watch() {
  if (watchdog) clearTimeout(watchdog);
  watchdog = null;
  if (waiting.size === 0 || !thread) return;
  const t = thread;
  watchdog = setTimeout(() => {
    void t.terminate();
    if (thread === t) stopped("the analysis took too long and was stopped");
  }, CALL_TIMEOUT_MS);
  watchdog.unref();
}

function send(call: Call): Promise<unknown> {
  if (!thread) {
    const t = new Worker(THREAD, { eval: true });
    // The thread never keeps the process alive on its own.
    t.unref();
    t.on("message", (m: { seq: number; result?: unknown; error?: string }) => {
      const w = waiting.get(m.seq);
      if (!w) return;
      waiting.delete(m.seq);
      watch();
      if (m.error !== undefined) w.reject(new Error(m.error));
      else w.resolve(m.result);
    });
    t.on("error", (e) => {
      if (thread === t) stopped(`the analysis engine failed: ${e.message}`);
    });
    t.on("exit", () => {
      if (thread === t) stopped("the analysis engine stopped");
    });
    thread = t;
  }
  const seq = nextSeq++;
  return new Promise((resolve, reject) => {
    waiting.set(seq, { resolve, reject });
    if (waiting.size === 1) watch();
    thread!.postMessage({ ...call, seq });
  });
}

/**
 * Purpose: a number that changes whenever the analysis thread was started again. Objects made before the change
 * are gone with the old thread, so whoever keeps them (NetworkService's walk graphs) drops them when it differs.
 */
export function wasmGeneration(): number {
  return generation;
}

async function remote<T>(module: ModuleName, cls: string, args: unknown[]): Promise<Remote<T>> {
  const path = modulePath(module);
  const id = nextId++;
  const made = generation;
  await send({ op: "new", path, cls, id, args });
  return new Proxy({} as Remote<T>, {
    get(_target, method) {
      // Not a promise itself: `await` asks every object for `then`.
      if (typeof method !== "string" || method === "then") return undefined;
      if (method === "free")
        return () => {
          if (thread && generation === made) void send({ op: "free", id }).catch(() => undefined);
        };
      return (...a: unknown[]) =>
        generation === made
          ? send({ op: "call", id, method, args: a })
          : Promise.reject(new Error("the analysis engine was restarted: try again"));
    },
  });
}

/** Purpose: a new walk analysis object in the analysis thread. Throws WasmMissingError. */
export function newWalkAnalysis(): Promise<Remote<WalkAnalysisWasm>> {
  return remote<WalkAnalysisWasm>("street-routing", "WalkAnalysis", []);
}

/** Purpose: a new street line router in the analysis thread. Throws WasmMissingError. */
export function newStreetLineEditor(): Promise<Remote<StreetLineEditorWasm>> {
  return remote<StreetLineEditorWasm>("street-routing", "StreetLineEditor", []);
}

/** Purpose: the street line router's default profile of a mode and its default rules, as JSON. */
export async function streetLineDefaults(mode: string): Promise<{ profile: string; rules: string }> {
  const path = modulePath("street-routing");
  const [profile, rules] = await Promise.all([
    send({ op: "static", path, cls: "StreetLineEditor", method: "default_profile", args: [mode] }),
    send({ op: "static", path, cls: "StreetLineEditor", method: "default_rules", args: [] }),
  ]);
  return { profile: profile as string, rules: rules as string };
}

/** Purpose: a journey planner over a published timetable, in the analysis thread. Throws WasmMissingError. */
export function newJourneyPlanner(
  timetableJson: string,
  settingsJson: string,
): Promise<Remote<JourneyPlannerWasm>> {
  return remote<JourneyPlannerWasm>("journey-planner", "JourneyPlanner", [timetableJson, settingsJson]);
}
