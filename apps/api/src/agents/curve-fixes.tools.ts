import { z } from "zod";
import type { ProjectActor } from "../projects/projects.service";
import type { ProjectRunsService } from "../simulation/project-runs";
import type { CornerMovesFound } from "../simulation/project-runs/corner-moves";
import { RailToolError } from "./rail.tools";
import type { RunToolHost } from "./run.tools";

/**
 * Agent tool that proposes fixes for a railway's tight curves (plan B3, 30 Dec 2026): for a track or a box, the
 * rail engine tries moving corner points by at most a set distance, and the radii the planner set, with its own
 * curve fitting, and gives the changes that lift squeezed or kinked curves to a target speed as ready
 * change_rail_track changes for apply_rail_changes (crates/rail-design `design::corner_moves`, through the bundle's
 * `railwayCornerMoves`, apps/web/src/server/railCornerMoves.ts). Nothing is saved.
 */

const projectId = z.uuid().describe("project id from list_projects");

/** Farthest a corner point may move by default, m (crates/rail-design `DEFAULT_MAX_MOVE_M`). */
export const DEFAULT_MAX_MOVE_M = 50;
/** Farthest a corner point may be asked to move, m (crates/rail-design `MAX_MOVE_M`). */
export const MAX_MOVE_M = 500;
/** Most tracks one call names. */
export const MAX_FIX_TRACKS = 200;
/** Most corner points change_rail_track takes for one track. */
export const MAX_CORNERS = 500;

/** What the curve fix tool needs. */
export interface CurveFixToolDeps {
  projectRuns: ProjectRunsService;
}

/** A change_rail_track change for apply_rail_changes. */
export interface CornerChange {
  tool: "change_rail_track";
  track: number;
  corners: NonNullable<CornerMovesFound["tracks"][number]["corners"]>;
}

/**
 * Purpose: the answer of suggest_curve_fixes from the engine's proposals: each track's proposal, and the ready
 * changes for apply_rail_changes (a track with more corner points than change_rail_track takes is left out of them,
 * and said so). Pure.
 */
export function curveFixAnswer(found: CornerMovesFound, scenario?: string): Record<string, unknown> {
  const changes: CornerChange[] = [];
  const tooMany: number[] = [];
  for (const t of found.tracks) {
    if (!t.corners) continue;
    if (t.corners.length > MAX_CORNERS) tooMany.push(t.track);
    else changes.push({ tool: "change_rail_track", track: t.track, corners: t.corners });
  }
  const curves = found.tracks.flatMap((t) => t.curves);
  return {
    version: found.version,
    ...(scenario ? { scenario } : {}),
    summary: {
      tracks: found.tracks.length,
      tight_curves: curves.length,
      lifted: curves.filter((c) => c.reached).length,
      changes: changes.length,
    },
    tracks: found.tracks,
    changes,
    ...(found.skipped.length ? { skipped: found.skipped.map(([track, why]) => ({ track, why })) } : {}),
    ...(found.more_tracks.length ? { more_tracks: found.more_tracks } : {}),
    ...(tooMany.length ? { too_many_corners: tooMany } : {}),
    ...(found.terrain ? { terrain: found.terrain } : {}),
    note:
      "Nothing was saved. To apply, send changes to apply_rail_changes with base_version set to version (at most 50 " +
      "changes a call)" +
      (scenario ? ` and scenario "${scenario}", the scenario these are for` : "") +
      "; each change replaces all its track's corner points. A curve with reached false is still " +
      "below its target radius after the changes; tighter lists other curves the changes would make tighter.",
  };
}

/** Purpose: register the curve fix tool. */
export function registerCurveFixTools(h: RunToolHost, d: CurveFixToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };

  server.registerTool(
    "suggest_curve_fixes",
    {
      title: "Suggest fixes for tight curves",
      description:
        "Proposes how to lift a railway's tight curves (radius below what the target speed needs, most often " +
        "squeezed between corner points too close together, or a kink too sharp for any curve) for the tracks " +
        "named or the curves in a box: the rail engine tries moving each tight curve's corner point and its " +
        "neighbours by at most max_move_m (default 50 m), lowering a neighbour's radius to the target, and raising " +
        "a corner's own radius that is below it, with the railway's own curve fitting, and keeps what lifts the " +
        "curve without making another curve of the track tighter. A corner stays put where a switch, slip, crossing, " +
        "bridge or tunnel, single-track stretch, a track end that meets another or a curve the planner accepted " +
        "stands on the stretch a change of it would reshape (held_by says which). Accepted curves are not lifted, " +
        "and a curve the changes cannot lift to the target is left as it is. " +
        "Nothing is saved: the answer gives each track's " +
        "tight curves before and after (corner counted from 0 in the track's corner points), the moves and radius " +
        "changes, and ready change_rail_track changes for apply_rail_changes with the railway's version (in a " +
        "scenario, apply them in the same scenario). The target " +
        "speed is target_speed_kmh (at most the mode's design speed) or, by default, the speed each track is " +
        "checked against (its own speed for an existing railway kept as it is, else the design speed). Storage " +
        "tracks are left out. Any member.",
      inputSchema: {
        project_id: projectId,
        scenario: z
          .string()
          .min(1)
          .max(64)
          .optional()
          .describe("look at the railway of this project scenario (stage), from list_project_scenarios"),
        tracks: z
          .array(z.number().int().min(1))
          .min(1)
          .max(MAX_FIX_TRACKS)
          .optional()
          .describe("the tracks to look at, by id; with area only their curves in the box"),
        area: z
          .tuple([
            z.number().min(-180).max(180),
            z.number().min(-90).max(90),
            z.number().min(-180).max(180),
            z.number().min(-90).max(90),
          ])
          .optional()
          .describe("only curves at corner points in this box, [west, south, east, north] in degrees"),
        max_move_m: z
          .number()
          .min(0)
          .max(MAX_MOVE_M)
          .optional()
          .describe(`farthest a corner point may move, m (default ${DEFAULT_MAX_MOVE_M})`),
        target_speed_kmh: z
          .number()
          .min(5)
          .max(400)
          .optional()
          .describe("the speed the curves should allow; default: the speed each track is checked against"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run(
      "project:read",
      async (a: {
        project_id: string;
        scenario?: string;
        tracks?: number[];
        area?: [number, number, number, number];
        max_move_m?: number;
        target_speed_kmh?: number;
      }) => {
        const { project_id, ...ask } = a;
        if (!ask.tracks && !ask.area) throw new RailToolError("name the tracks, or give an area, to look at");
        if (ask.area && (ask.area[0] >= ask.area[2] || ask.area[1] >= ask.area[3]))
          throw new RailToolError(
            "area is [west, south, east, north], with west below east and south below north",
          );
        const found = await d.projectRuns.railwayCornerMoves(actor, project_id, ask);
        if (!found) throw new RailToolError("the project has no railway");
        return curveFixAnswer(found, ask.scenario);
      },
    ),
  );
}
