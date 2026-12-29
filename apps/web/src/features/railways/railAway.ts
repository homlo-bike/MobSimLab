/**
 * A railway built with its terrain in a Web Worker, shared by everything on the page that needs the same
 * railway at the same time (the network tables, the timetables, the costs, the scenarios, the map exports):
 * each used to start an engine of its own and build the Damascus network again, 14 s each.
 */
import { CalculationCancelled } from "../../projects/cancelled";
import { trackStep } from "../../projects/calcProgress";
import { loadRailEngineAway, type RailEngineAway } from "./engine";
import { buildWithTerrainAway, type HeightsFetcher } from "./terrainTiles";
import type { Network, RailView } from "./types";

/** A railway built in the worker: its engine, the view, and why the heights did not load (null: they did). */
export interface BuiltAway {
  engine: RailEngineAway;
  view: RailView;
  failed: string | null;
}

interface Shared {
  fetchHeights: HeightsFetcher;
  uses: number;
  ready: Promise<BuiltAway>;
  stop: () => void;
}
const shared = new Map<string, Shared>();

/**
 * Purpose: do something with a railway built in the worker, building it once for everyone who asks for the
 * same railway meanwhile. The engine is closed when the last one is done.
 * Inputs: the railway, the height source, and what to do with the build (plan services on `engine`; do not
 * build on it or close it). Output: what `work` gives. Throws when the build fails.
 * Side effects: loads the engine; fetches heights; may start and end a worker.
 */
export async function withBuiltAway<T>(
  railway: Network,
  fetchHeights: HeightsFetcher,
  work: (built: BuiltAway & { stop: () => void }) => Promise<T>,
): Promise<T> {
  const key = JSON.stringify(railway);
  let s = shared.get(key);
  if (!s || s.fetchHeights !== fetchHeights) {
    let started: RailEngineAway | null = null;
    let stopped = false;
    const made: Shared = {
      fetchHeights,
      uses: 0,
      ready: loadRailEngineAway().then(async (engine) => {
        started = engine;
        try {
          if (stopped) throw new CalculationCancelled("the calculation was cancelled");
          const built = await buildWithTerrainAway(engine, railway, fetchHeights);
          // Cancelled while it built (the heights loading): answers kept from earlier can finish a build
          // without the closed engine, and the work must not go on with it.
          if (stopped) throw new CalculationCancelled("the calculation was cancelled");
          return { engine, ...built };
        } catch (e) {
          engine.dispose();
          throw e;
        }
      }),
      // A cancelled calculation: the engine and its planners end, and the next one builds anew.
      stop: () => {
        stopped = true;
        if (shared.get(key) === made) shared.delete(key);
        started?.dispose();
      },
    };
    void trackStep("results.step.railway", made.ready, undefined, made.stop).catch(() => undefined);
    s = made;
    shared.set(key, s);
  }
  const mine = s;
  mine.uses++;
  try {
    return await work({ ...(await mine.ready), stop: mine.stop });
  } finally {
    if (--mine.uses === 0) {
      if (shared.get(key) === mine) shared.delete(key);
      void mine.ready.then(
        (b) => b.engine.dispose(),
        () => undefined,
      );
    }
  }
}
