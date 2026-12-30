/**
 * Corner moves that lift a railway's tight curves to a target speed, for an agent (MCP `suggest_curve_fixes`): the
 * railway is built as its checks build it (with the streets under it), and the rail engine proposes moves of the tracks' corner points (and
 * radius changes) with its own curve fitting (crates/rail-design `design::corner_moves`). Nothing is saved: the
 * answer is each track's corner points as change_rail_track takes them.
 */
import { loadRailEngineUnmapped } from "../features/railways/engine";
import type { CornerMoveAsk, CornerMoves, Network } from "../features/railways/types";
import type { ProjectPlugin } from "../plugins/registry";
import type { PreferencesDoc } from "../workspace/preferences";
import { buildIt, naming } from "./rail-edit/common";
import { railwayIn, type StageAsk, stageOf } from "./railStages";
import {
  type CostApi,
  inProject,
  type ProjectDocs,
  railReady,
  type StreetTileApi,
  withRailRules,
} from "./runs/engines";
import { railHeights, type TerrainTilesApi } from "./runs/edits";

/** What an agent asks for: the engine's ask, in a scenario. */
export type CornerMovesAsk = CornerMoveAsk & Pick<StageAsk, "scenario">;

/** What the corner moves give: the engine's answer, and why the terrain heights did not load (null when they did). */
export type CornerMovesDone = (CornerMoves & { terrain: string | null }) | null;

/**
 * Purpose: the corner moves that lift the tight curves of the project's railway (in the scenario asked for), with
 * the project's rail rules, vehicles and plugins in force. Output: the engine's proposals; null without a railway.
 * Throws when the rail engine was not loaded, or the engine has no corner moves.
 */
export async function railwayCornerMoves(
  docs: ProjectDocs,
  plugins: readonly ProjectPlugin[],
  ask: CornerMovesAsk,
  api: Pick<CostApi, "heights"> & Partial<TerrainTilesApi> & Partial<Pick<StreetTileApi, "streetTile">>,
): Promise<CornerMovesDone> {
  if (!railReady) throw new Error("the rail engine was not loaded");
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const where = stageOf(docs.scenarios, { scenario: ask.scenario });
  const railway = railwayIn((docs.railway ?? null) as Network | null, where.stage, where.base);
  if (!railway || railway.stations.length + railway.tracks.length === 0) return null;
  const engineAsk: CornerMoveAsk = {
    ...(ask.tracks ? { tracks: ask.tracks } : {}),
    ...(ask.area ? { area: ask.area } : {}),
    ...(ask.max_move_m !== undefined ? { max_move_m: ask.max_move_m } : {}),
    ...(ask.target_speed_kmh !== undefined ? { target_speed_kmh: ask.target_speed_kmh } : {}),
  };
  return withRailRules(docs, () =>
    inProject(prefs, docs.fleet, plugins, async () => {
      const e = naming(await loadRailEngineUnmapped());
      try {
        // With the streets under the railway, as its checks build it, so a tram curve at a street corner has the
        // street's room and the level crossings hold their corners.
        const streetTile = api.streetTile ? (x: number, y: number) => api.streetTile!(x, y) : undefined;
        const { terrain } = await buildIt(e, railway, railHeights(api), streetTile);
        if (!e.cornerMoves) throw new Error("this rail engine cannot propose corner moves");
        return { ...e.cornerMoves(engineAsk), terrain };
      } finally {
        e.dispose();
      }
    }),
  );
}
