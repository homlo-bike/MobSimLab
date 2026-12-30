/**
 * The project runs service's corner moves (apps/api/src/simulation/project-runs.ts is the service): the rail engine's
 * proposals of corner point moves that lift a railway's tight curves to a target speed (the bundle's
 * `railwayCornerMoves`, apps/web/src/server/railCornerMoves.ts). Read only: nothing is saved.
 */
import { BadRequestException, ServiceUnavailableException } from "@nestjs/common";
import { type ProjectActor, ProjectsService } from "../../projects/projects.service";
import { PluginsService } from "../../plugins/plugins.service";
import { CallerGoneError } from "../../agents/agent-call";
import { type DataCall, buildInThread } from "./thread";

/** The drawings a railway build reads. */
const RAIL_DOCS = ["railway", "preferences", "fleet", "scenarios"] as const;

/** What an agent asks for (apps/web/src/server/railCornerMoves.ts `CornerMovesAsk`). */
export interface CornerMovesAsk {
  scenario?: string;
  tracks?: number[];
  area?: [number, number, number, number];
  max_move_m?: number;
  target_speed_kmh?: number;
}

/** A tight curve as it is and as the proposed changes leave it. */
export interface CornerCurveFix {
  corner: number;
  lonlat: [number, number];
  target_radius_m: number;
  radius_m: number | null;
  speed_kmh: number | null;
  squeezed: boolean;
  new_radius_m: number | null;
  new_speed_kmh: number | null;
  reached: boolean;
  /**
   * Why its corner, or a neighbour it needs, stays put: what stands on the stretch a change there would reshape (a
   * switch, a slip, a crossing, a bridge or tunnel, a single-track stretch, a track end that meets another, or a curve the planner accepted); null
   * when nothing does.
   */
  held_by:
    "switch" | "slip" | "crossing" | "structure" | "single_track" | "track_end" | "accepted_curve" | null;
}

/** One corner point as change_rail_track's corners take it. */
export interface CornerOut {
  lonlat: [number, number];
  radius_m: number | null;
  transition_m: number | null;
  level: string | null;
}

/** What the engine proposes for one track (crates/rail-design `design::TrackCornerMoves`). */
export interface TrackCornerMoves {
  track: number;
  target_speed_kmh: number;
  curves: CornerCurveFix[];
  moves: { corner: number; from: [number, number]; to: [number, number]; moved_m: number }[];
  radius_changes: { corner: number; from: number | null; to: number }[];
  tighter: CornerCurveFix[];
  corners: CornerOut[] | null;
}

/** What the corner moves give (apps/web/src/server/railCornerMoves.ts `CornerMovesDone`), with the railway's version. */
export interface CornerMovesFound {
  tracks: TrackCornerMoves[];
  skipped: [number, string][];
  more_tracks: number[];
  /** Why the terrain heights did not load (null when they did). */
  terrain: string | null;
  /** The version of the railway the moves are for. */
  version: number | null;
}

export class ProjectRunsCornerMoves {
  constructor(
    private readonly projects: ProjectsService,
    private readonly plugins: PluginsService,
    private readonly data: (projectId: string) => DataCall,
  ) {}

  /**
   * Purpose: the rail engine's corner moves that lift the tight curves of the project's saved railway (in the
   * scenario asked for), built as its checks build it. Inputs: the caller (any member), the project and what to look
   * for. Output: the proposals with the railway's version; null without a railway.
   * Throws: the projects service's refusal (404, 403); 400 when the build failed; 503 when the bundle is missing.
   */
  async cornerMoves(
    actor: ProjectActor,
    projectId: string,
    ask: CornerMovesAsk,
  ): Promise<CornerMovesFound | null> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(RAIL_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    let r: Omit<CornerMovesFound, "version"> | null;
    try {
      r = await buildInThread<Omit<CornerMovesFound, "version"> | null>(
        "railwayCornerMoves",
        [docs, plugins, ask],
        this.data(projectId),
      );
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the railway's curves could not be looked at: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    return r && { ...r, version: all.railway?.version ?? null };
  }
}
