import { timeEngine } from "../../logging/timing";
import { startEngine } from "../../shell/serverWorker";
import { type EngineMsg, errorWithMsg } from "../../i18n/engine";
import type { CapacityEngine, EngineLoader } from "./types";

/**
 * Purpose: load a network and its lines into a capacity run web worker.
 * Inputs: the drawn railway's topology and its lines (JSON texts).
 * Output: an engine whose calls run in the worker; `dispose` ends the worker.
 * Dependencies: apps/web/src/wasm/rail-sim, built by tools/wasm/build-rail-sim.sh.
 */
export const loadWorkerEngine: EngineLoader = async (src) => {
  // On the server (shell/serverWorker.ts); in the page only in the static viewer.
  const worker = startEngine(
    "capacity",
    () => new Worker(new URL("./capacity.worker.ts", import.meta.url), { type: "module" }),
  );
  let next = 0;
  const waiting = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>();
  worker.onmessage = (
    e: MessageEvent<{ id: number; ok: boolean; value?: unknown; error?: string; msg?: EngineMsg }>,
  ) => {
    const w = waiting.get(e.data.id);
    if (!w) return;
    waiting.delete(e.data.id);
    if (e.data.ok) w.ok(e.data.value);
    else w.fail(errorWithMsg(e.data.error ?? "the capacity run failed", e.data.msg));
  };
  // Once the engine stopped (the connection to the server was lost, the server restarted), every later call
  // fails at once: it waited for ever, and the replay stayed at "Loading the replay…" (Webtop retest, 10 Dec).
  let stopped: Error | null = null;
  worker.onerror = (e) => {
    stopped = new Error(e.message || "the capacity run stopped");
    for (const w of waiting.values()) w.fail(stopped);
    waiting.clear();
  };
  const call = <T>(op: string, args: Record<string, unknown> = {}) =>
    timeEngine(
      "capacity",
      op,
      new Promise<T>((ok, fail) => {
        if (stopped) return fail(stopped);
        const id = next++;
        waiting.set(id, { ok: ok as (v: unknown) => void, fail });
        worker.postMessage({ id, op, ...args });
      }),
    );
  try {
    await call("load", { network: src.topology, lines: src.lines });
  } catch (e) {
    worker.terminate();
    throw e;
  }
  const engine: CapacityEngine = {
    lines: () => call("lines"),
    notes: () => call("notes"),
    run: (params) => call("run", { params }),
    sweepHeadways: (params, line, works) => call("sweepHeadways", { params, line, works }),
    sweepPoint: (params, line, headway) => call("sweepPoint", { params, line, headway }),
    replay: (params, frame) => call("replay", { params, frame }),
    dispose: () => worker.terminate(),
    stopped: () => stopped !== null,
  };
  return engine;
};
