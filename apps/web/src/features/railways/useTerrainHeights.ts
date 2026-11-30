import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from "react";
import type { RailEditorEngine } from "./editorEngine";
import { loadTerrainTiles } from "./terrainTiles";
import type { LonLat, RailView, Track } from "./types";

export { fetchTerrainHeights } from "./terrainTiles";

/** Rebuilds over new tiles at most before a publish: a profile now known can reach tiles not needed before. */
const MAX_PASSES = 8;

/**
 * Purpose: terrain heights under the tracks and stations (ADR-0033 decision 18): after a build, every tile
 * it still needs is fetched from the shared terrain source in one go, and one rebuild follows. (They came 72
 * at a time with a rebuild after each lot: nine rebuilds of a national network when the page opened.)
 * Output: why heights did not load (null when they did), `retry`, which asks again for the missing tiles, and
 * `loadAllTerrain`, which loads every tile still missing (before a publish).
 * Side effects: bumps `setStreets` once the tiles are in the engine.
 */
export function useTerrainHeights({
  engine,
  view,
  draft,
  fetchHeights,
  setStreets,
}: {
  engine: MutableRefObject<RailEditorEngine | null>;
  view: RailView | null;
  draft: Track | null;
  fetchHeights: (points: LonLat[]) => Promise<(number | null)[]>;
  setStreets: Dispatch<SetStateAction<number>>;
}) {
  const terrainBusy = useRef(false);
  /** Tiles that did not load: asked for again only with `retry`, not after every build. */
  const failedTiles = useRef(new Set<string>());
  const [terrainError, setTerrainError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const e = engine.current;
    if (!view || !e || draft) return;
    const timer = setTimeout(() => {
      if (terrainBusy.current || engine.current !== e) return;
      terrainBusy.current = true;
      void (async () => {
        const missing = await e.missingTerrainTiles();
        const want = missing.filter(([x, y]) => !failedTiles.current.has(`${x}/${y}`));
        if (!want.length) return;
        const before = new Set(missing.map(([x, y]) => `${x}/${y}`));
        const { added, failed } = await loadTerrainTiles(e, want, fetchHeights);
        if (engine.current !== e) return;
        if (failed) {
          // Whatever is still missing after this did not load.
          const still = await e.missingTerrainTiles();
          for (const [x, y] of still) if (before.has(`${x}/${y}`)) failedTiles.current.add(`${x}/${y}`);
        }
        setTerrainError(failed);
        if (added) setStreets((n) => n + 1);
      })()
        .catch((err: unknown) => {
          if (engine.current === e) setTerrainError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          terrainBusy.current = false;
        });
    }, 400);
    return () => clearTimeout(timer);
  }, [engine, setStreets, view, draft, fetchHeights, attempt]);

  /**
   * Purpose: load every terrain tile the drawing needs before a timetable is planned on it, so that the
   * trains climb the real gradients (a publish made before the heights arrived ran on flat ground).
   * Input: `rebuild` builds the drawing again, which gives the tracks their profiles over the new tiles.
   * Output: why the heights did not load (null when they all did).
   * Side effects: adds the tiles to the engine and rebuilds; bumps `setStreets` when tiles were added.
   */
  const loadAllTerrain = async (
    e: RailEditorEngine,
    rebuild: () => Promise<unknown>,
  ): Promise<string | null> => {
    let failed: string | null = null;
    let added = 0;
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      const want = await e.missingTerrainTiles();
      if (!want.length) break;
      const r = await loadTerrainTiles(e, want, fetchHeights);
      added += r.added;
      if (r.added) await rebuild();
      if (r.failed || !r.added) {
        failed = r.failed ?? "Terrain heights did not load.";
        break;
      }
    }
    if (engine.current === e) {
      setTerrainError(failed);
      if (added) setStreets((n) => n + 1);
    }
    return failed;
  };

  return {
    terrainError,
    retryTerrain: () => {
      failedTiles.current.clear();
      setAttempt((n) => n + 1);
    },
    loadAllTerrain,
  };
}
