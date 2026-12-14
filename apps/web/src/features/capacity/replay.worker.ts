/// <reference lib="webworker" />
/**
 * The replay engine: makes the system test's replay for the map on the server (ADR-0048; shell/serverWorker.ts),
 * runs the movement checks on it and fixes what they find (replayBuild.ts). The page sends what the replay is
 * made from and plays what comes back.
 * It also runs the test's street lines together (streetRun.ts `runStreetNetwork`).
 * Messages: { id, op: "replay", input } (replayBuild.ts `ReplayInput`) | { id, op: "streets", streets, params,
 * stops }.
 * Replies: { id, ok: true, value } (replayBuild.ts `ReplayOutput`; streetRun.ts `StreetNetworkResult`) or
 * { id, ok: false, error, msg? }.
 */
import init, { CapacityRunner } from "../../wasm/rail-sim/rail_sim_wasm.js";
import { buildReplay, type ReplayInput } from "./replayBuild";
import type { RailReplay } from "./types";
import { runStreetNetwork, type StopSettings, type StreetRunParams } from "./streetRun";

let ready: Promise<unknown> | null = null;
/** The last network the rail engine loaded, kept for the next replay of the same network. */
let loaded: { key: string; runner: CapacityRunner } | null = null;

type Msg = {
  id: number;
  op: string;
  input?: ReplayInput;
  streets?: Parameters<typeof runStreetNetwork>[0];
  params?: StreetRunParams;
  stops?: StopSettings;
};

/** Purpose: the rail engine's replay of a network, loading the network only when it changed. */
function railReplay(topology: string, lines: string, params: object, frameS: number): RailReplay {
  const key = `${topology.length}|${lines.length}|${topology.slice(0, 64)}|${lines}`;
  if (loaded?.key !== key) {
    loaded?.runner.free();
    loaded = { key, runner: new CapacityRunner(topology, lines) };
  }
  return JSON.parse(loaded.runner.replay(JSON.stringify(params), frameS)) as RailReplay;
}

self.onmessage = async (e: MessageEvent<Msg>) => {
  const m = e.data;
  try {
    if (m.op === "streets" && m.streets && m.params) {
      self.postMessage({ id: m.id, ok: true, value: runStreetNetwork(m.streets, m.params, m.stops) });
      return;
    }
    if (m.op !== "replay" || !m.input) throw new Error(`unknown operation ${m.op}`);
    const input = m.input;
    if (input.rail?.lines && !input.rail.replay) {
      ready ??= init();
      await ready;
    }
    self.postMessage({ id: m.id, ok: true, value: buildReplay(input, railReplay) });
  } catch (err) {
    const msg = err instanceof Error ? (err as Error & { msg?: unknown }).msg : undefined;
    self.postMessage({ id: m.id, ok: false, error: err instanceof Error ? err.message : String(err), msg });
  }
};
