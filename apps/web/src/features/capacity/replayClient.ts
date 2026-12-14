import { startEngine } from "../../shell/serverWorker";
import { type EngineMsg, errorWithMsg } from "../../i18n/engine";
import { buildReplay, type ReplayInput, type ReplayOutput } from "./replayBuild";
import type { SavedStreetLine } from "../street-lines/saved";
import {
  runStreetNetwork,
  type StopSettings,
  type StreetNetworkResult,
  type StreetRunParams,
} from "./streetRun";

/** Makes the system test's replay: on the server in the app, a stand-in in tests. */
export type ReplayMaker = (input: ReplayInput) => Promise<ReplayOutput>;

/** Raised where no server can make the replay (the static viewer). */
export class NoReplayServer extends Error {
  constructor() {
    super("the replay is made on the server, which the static viewer does not have");
    this.name = "NoReplayServer";
  }
}

/**
 * Purpose: one call of the server's replay engine (replay.worker.ts): the engine is started for the call and
 * stopped after it. Where the page has no Web Workers (the unit tests), the call runs in the page.
 */
function callEngine<T>(op: string, args: Record<string, unknown>, inPage: () => T): Promise<T> {
  if (import.meta.env.MODE === "test" && typeof Worker === "undefined") {
    try {
      return Promise.resolve(inPage());
    } catch (e) {
      return Promise.reject(e);
    }
  }
  const worker = startEngine(
    "replay",
    () => new Worker(new URL("./replay.worker.ts", import.meta.url), { type: "module" }),
  );
  return new Promise<T>((ok, fail) => {
    worker.onmessage = (
      e: MessageEvent<{ id: number; ok: boolean; value?: T; error?: string; msg?: EngineMsg }>,
    ) => {
      worker.terminate();
      if (e.data.ok && e.data.value !== undefined) ok(e.data.value);
      else fail(errorWithMsg(e.data.error ?? "the replay engine failed", e.data.msg));
    };
    worker.onerror = (e) => {
      worker.terminate();
      fail(new Error(e.message || "the replay engine stopped"));
    };
    worker.postMessage({ id: 0, op, ...args });
  });
}

/**
 * Purpose: make the system test's replay on the server's replay engine and wait for it. The static viewer has
 * no server, so it plays no test replay (only replays saved with the project); the visual tests run the engine
 * in the page.
 * Inputs: what the replay is made from. Output: the replay with the checks' findings.
 */
export const makeReplayOnServer: ReplayMaker = (input) => {
  if (import.meta.env.MODE === "static") return Promise.reject(new NoReplayServer());
  return callEngine("replay", { input }, () => buildReplay(input));
};

/** Runs the street lines of a test together: on the server in the app, a stand-in in tests. */
export type StreetRunner = (
  streets: readonly { line: SavedStreetLine; index: number }[],
  p: StreetRunParams,
  s: StopSettings,
) => Promise<StreetNetworkResult>;

/**
 * Purpose: run the test's street lines together on the server's replay engine (streetRun.ts
 * `runStreetNetwork`): their trips with traffic, many times, and what they mean for each line and stop. The
 * static viewer, which has no server, runs them in the page.
 */
export const runStreetsOnServer: StreetRunner = (streets, p, s) => {
  if (import.meta.env.MODE === "static") return Promise.resolve(runStreetNetwork(streets, p, s));
  return callEngine("streets", { streets, params: p, stops: s }, () => runStreetNetwork(streets, p, s));
};

/** Fetches ground heights at points (railways/terrainTiles.ts `HeightsFetcher`). */
type Heights = (points: [number, number][]) => Promise<(number | null)[]>;

/**
 * Purpose: the ground height along each leg of the street lines, for the replay's hills: by the line's index
 * among the project's street lines, then by leg (null where a height is missing). One request for all of them.
 * Inputs: the lines with their index, and how heights are fetched. Output: the heights, or undefined when they
 * cannot load (the replay then drives on flat ground).
 */
export async function streetHeights(
  streets: readonly { line: ReplayInput["streets"][number]["line"]; index: number }[],
  fetchHeights: Heights,
): Promise<ReplayInput["heights"]> {
  const points: [number, number][] = [];
  for (const { line } of streets) for (const leg of line.view.legs) points.push(...leg.coords);
  if (!points.length) return undefined;
  let all: (number | null)[];
  try {
    all = await fetchHeights(points);
  } catch {
    return undefined;
  }
  if (all.length !== points.length) return undefined;
  const out: NonNullable<ReplayInput["heights"]> = {};
  let i = 0;
  for (const { line, index } of streets)
    out[index] = line.view.legs.map((leg) => {
      const h = all.slice(i, (i += leg.coords.length));
      return h.every((x): x is number => typeof x === "number" && Number.isFinite(x)) ? h : null;
    });
  return out;
}
