import { ConflictException } from "@nestjs/common";
import { z } from "zod";
import type { ProjectActor } from "../projects/projects.service";
import type { ProjectRunsService } from "../simulation/project-runs";
import { AgentRefusal } from "./raw";
import type { RunToolHost } from "./run.tools";

/**
 * Agent tools that change a project's railway the way the Create tab's railway tool does (batch 5): stations,
 * tracks, removing elements and service lines, each built with the tool's engine and answered with its findings,
 * and the tool's checks of the saved railway. The bundle (`apps/web/src/server/railEdit.ts`) makes each change with
 * the tool's own document functions.
 */

/** A railway change refused for the agent. */
export class RailToolError extends AgentRefusal {}

const projectId = z.uuid().describe("project id from list_projects");
const lonlat = z
  .tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])
  .describe("[longitude, latitude]");
const baseVersion = z
  .number()
  .int()
  .min(1)
  .nullable()
  .describe(
    "the version of the railway that get_project or read_project_data gave; null when none was saved",
  );
const level = z
  .enum(["underground2", "underground", "cutting", "street", "elevated", "elevated2"])
  .describe("underground2 and elevated2 are the second level below or above");
const mode = z.enum([
  "tram",
  "light_rail",
  "metro",
  "commuter_rail",
  "regional_rail",
  "long_distance_rail",
  "high_speed_rail",
]);
const note = z
  .string()
  .max(2000)
  .describe("your notes on this element (reasoning, sources); not used in calculations");
const elementId = z.number().int().min(1);

const stationFields = {
  name: z.string().trim().min(1).max(120).optional(),
  rotation_deg: z
    .number()
    .min(-360)
    .max(360)
    .optional()
    .describe(
      "direction of the platforms, degrees counter-clockwise from east: 0 runs east–west, 90 north–south",
    ),
  level: level.optional(),
  side_platforms: z.number().int().min(0).max(4).optional(),
  island_platforms: z.number().int().min(0).max(6).optional(),
  platform_length_m: z.number().min(10).max(800).optional(),
  mode: mode.nullable().optional().describe("the station's railway system; null: the network's"),
  features: z
    .array(
      z.enum([
        "step_free",
        "ramp",
        "elevator",
        "escalator",
        "tactile_paving",
        "toilets",
        "bike_parking",
        "central_station",
        "bus_station",
        "airport",
        "seaport",
        "park_and_ride",
        "hospital",
        "university",
        "stadium",
      ]),
    )
    .max(20)
    .optional(),
  existing: z.boolean().optional().describe("re-uses an existing station structure (costed as refurbished)"),
  note: note.optional(),
};

const trackFields = {
  name: z.string().trim().max(120).optional(),
  tracks: z
    .union([z.literal(1), z.literal(2)])
    .optional()
    .describe("single or double track; default 2"),
  level: level.optional().describe("default street"),
  power: z.enum(["auto", "overhead", "third_rail", "none"]).optional(),
  use: z.enum(["running", "storage"]).optional(),
  bed: z.enum(["auto", "ballast", "embedded"]).optional(),
  tunnel: z.enum(["auto", "cut_and_cover", "tbm"]).optional(),
  structure: z.enum(["auto", "elevated", "viaduct", "bridge"]).optional(),
  existing: z.boolean().optional().describe("re-uses an existing tunnel, bridge or viaduct"),
  land: z.boolean().optional().describe("runs outside public roads and needs land bought"),
  mode: mode.nullable().optional(),
  note: note.optional(),
};
const via = z
  .array(lonlat)
  .max(500)
  .describe("corner points the track bends at, in order; curves are fitted at each with the design's radius");
const trackEnd = z
  .union([z.strictObject({ station: elementId }), z.strictObject({ lonlat })])
  .describe(
    "a station id (the track joins the station end that faces it), or a map point (a free track end)",
  );

const lineFields = {
  name: z.string().trim().min(1).max(120).optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  stations: z
    .array(elementId)
    .max(500)
    .optional()
    .describe("station ids, first terminal to last; trains run back in reverse"),
  vehicle: z
    .string()
    .max(100)
    .optional()
    .describe("catalogue train id; default: the train that suits the platforms"),
  units: z.number().int().min(1).max(8).optional().describe("units coupled per train"),
  first_min: z.number().int().min(0).max(1439).optional().describe("first departure, minutes after midnight"),
  last_min: z
    .number()
    .int()
    .min(0)
    .max(2879)
    .optional()
    .describe("last departure, minutes after midnight (past 24:00 is over 1440)"),
  peak_headway_min: z.number().min(1).max(240).optional(),
  offpeak_headway_min: z.number().min(1).max(480).optional(),
  dwell_s: z
    .number()
    .min(0)
    .max(1800)
    .nullable()
    .optional()
    .describe("dwell at intermediate stops; null: the mode's"),
  turnback_min: z
    .number()
    .min(0)
    .max(240)
    .nullable()
    .optional()
    .describe("shortest turnaround at the ends; null: the project's"),
  reverse_at: z.array(elementId).max(50).optional().describe("stations where trains reverse"),
  recovery_share: z
    .number()
    .min(0)
    .max(1)
    .nullable()
    .optional()
    .describe("recovery margin, 0.07 = 7 %; null: the project's"),
};

/** What the railway tools need. */
export interface RailToolDeps {
  projectRuns: ProjectRunsService;
}

/** Purpose: register the railway tools (with the Tables tab's calculations made on the server). */
export function registerRailTools(h: RunToolHost, d: RailToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };
  const write = {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  } as const;
  const remove = { ...write, destructiveHint: true } as const;

  const edit = async (
    tool: string,
    a: { project_id: string; base_version: number | null } & Record<string, unknown>,
    ask: Record<string, unknown> & { action: string },
  ) => {
    let r;
    try {
      r = await d.projectRuns.railwayEdit(
        { ...actor, agent: { connectionId: h.connectionId, client: h.clientName, tool } },
        a.project_id,
        ask,
        a.base_version,
      );
    } catch (e) {
      if (e instanceof ConflictException)
        throw new RailToolError(
          "someone saved the railway since base_version, so nothing was saved; read railway again (get_project gives its version) and redo the change",
        );
      throw e;
    }
    return {
      saved: true,
      kind: "railway",
      version: r.version,
      previous_version: a.base_version,
      updated_at: r.updatedAt,
      made: r.made,
      railway: r.summary,
      findings: r.findings,
      line_problems: r.line_problems,
      ...(r.terrain ? { terrain: `checked without ground heights: ${r.terrain}` } : {}),
      note: "Saved and built by the railway tool's engine; findings are its Checks, errors first. Everyone with the project open sees the change; it is in the project's audit trail.",
    };
  };
  /** The arguments of a tool without the project and version, as the change the bundle takes. */
  const rest = (a: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(a).filter(([k]) => k !== "project_id" && k !== "base_version"));

  server.registerTool(
    "check_railway",
    {
      title: "Check railway",
      description:
        "The railway tool's checks of a project's saved railway, as its Checks list shows them: the railway built " +
        "with its terrain heights, its errors and warnings (curves, gradients, platforms, turnbacks, crossings…) with " +
        "the station, track or switch each is about, its size, and the service lines the timetables cannot run yet.",
      inputSchema: { project_id: projectId },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run("project:read", async ({ project_id }: { project_id: string }) => {
      const r = await d.projectRuns.railwayChecks(actor, project_id);
      if (!r) return { railway: null, note: "The project has no railway drawn." };
      return {
        railway: r.summary,
        findings: r.findings,
        line_problems: r.line_problems,
        ...(r.terrain ? { terrain: `checked without ground heights: ${r.terrain}` } : {}),
      };
    }),
  );

  server.registerTool(
    "add_rail_station",
    {
      title: "Add rail station",
      description:
        "Add a station to a project's railway, as the railway tool's Station tool does: placed at a map point, an " +
        "island platform by default, the design's platform length, at street level. Set rotation_deg so the " +
        "platforms follow the line. Then join it with add_rail_track. On a project without a railway, network_mode " +
        "sets the railway's mode (default metro). Owners and Editors; saves the railway as a new version.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        lonlat,
        network_mode: mode.optional().describe("the railway's mode, for the first station of a project"),
        ...stationFields,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("add_rail_station", a, { action: "add_station", ...rest(a) }),
    ),
  );

  server.registerTool(
    "change_rail_station",
    {
      title: "Change rail station",
      description:
        "Change a station of a project's railway: move it (lonlat), turn it, rename it, change its level, " +
        "platforms, length, mode, facilities or notes. Tracks joined to it follow. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        station: elementId.describe("the station's id (read_project_data railway, or a tool's made)"),
        lonlat: lonlat.optional(),
        ...stationFields,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("change_rail_station", a, { action: "change_station", ...rest(a) }),
    ),
  );

  server.registerTool(
    "add_rail_track",
    {
      title: "Add rail track",
      description:
        "Draw a track, as the railway tool's Track tool does: from a station or map point, through corner points " +
        "(via), to a station or map point. At a station it joins the end facing the track, on the station tracks a " +
        "train runs straight through on; the straight leads out of the stations are worked out as in the tool. A " +
        "track whose free end meets another's free end joins it. Double track at street level by default. Owners and " +
        "Editors; the answer gives the new track's id and the tool's findings.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        from: trackEnd,
        to: trackEnd,
        via: via.optional(),
        ...trackFields,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("add_rail_track", a, { action: "add_track", ...rest(a) }),
    ),
  );

  server.registerTool(
    "change_rail_track",
    {
      title: "Change rail track",
      description:
        "Change a track of a project's railway: its corner points (via replaces them all), name, single or double " +
        "track, level, power, use (running or storage), track bed, tunnel method, structure, existing, land and mode. " +
        "Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        track: elementId.describe("the track's id"),
        via: via.optional(),
        ...trackFields,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("change_rail_track", a, { action: "change_track", ...rest(a) }),
    ),
  );

  server.registerTool(
    "remove_rail_element",
    {
      title: "Remove rail element",
      description:
        "Remove a station, track, switch or signal from a project's railway, as the railway tool's Delete does: " +
        "tracks joined to a removed station keep their shape with a free end; a removed track takes its switches " +
        "with it. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        id: elementId.describe("the element's id"),
      },
      annotations: remove,
    },
    run("project:write", (a: { project_id: string; base_version: number | null; id: number }) =>
      edit("remove_rail_element", a, { action: "remove", id: a.id }),
    ),
  );

  server.registerTool(
    "add_rail_service_line",
    {
      title: "Add rail service line",
      description:
        "Add a service line to a project's railway, as the railway tool's Service lines do: its stations in order, " +
        "the train (by default the one that suits the platforms, of the vehicles the project uses), the headways in " +
        "and out of the peaks and the service hours (default 05:00 to 24:00 with the mode's headways). Owners and " +
        "Editors; line_problems says what the timetables still need.",
      inputSchema: { project_id: projectId, base_version: baseVersion, ...lineFields },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("add_rail_service_line", a, { action: "add_line", ...rest(a) }),
    ),
  );

  server.registerTool(
    "change_rail_service_line",
    {
      title: "Change rail service line",
      description:
        "Change a service line of a project's railway: stations (the whole list), train, units, headways, service " +
        "hours, dwell, turnaround, reversals, recovery margin, name or colour. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        line: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .describe("the line's id, or its name when no other line has it"),
        ...lineFields,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("change_rail_service_line", a, { action: "change_line", ...rest(a) }),
    ),
  );

  server.registerTool(
    "remove_rail_service_line",
    {
      title: "Remove rail service line",
      description: "Remove a service line from a project's railway. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        line: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .describe("the line's id, or its name when no other line has it"),
      },
      annotations: remove,
    },
    run("project:write", (a: { project_id: string; base_version: number | null; line: string }) =>
      edit("remove_rail_service_line", a, { action: "remove_line", line: a.line }),
    ),
  );
}
