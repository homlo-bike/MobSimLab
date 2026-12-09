import { ConflictException } from "@nestjs/common";
import { z } from "zod";
import type { ProjectActor } from "../projects/projects.service";
import type { ProjectRunsService } from "../simulation/project-runs";
import { AgentRefusal } from "./raw";
import type { RunToolHost } from "./run.tools";

/**
 * Agent tools for the Create tab's depot tool: read the project's road depots with the tool's checks (swept paths,
 * the driving network inside, capacity against the fleet of the lines using each) and Dynamic sizing; make or
 * change a depot's name, modes, outline, gates and zones; lay it out with Auto layout; shrink it to the area its
 * fleet needs; move or resize a lane; and remove a depot. The bundle (`apps/web/src/server/depotEdit.ts`) uses
 * the tool's own model and the depot layout engine. Which depot a street line uses is set on the line
 * (change_street_line's depot).
 */

/** A depot step refused for the agent. */
export class DepotToolError extends AgentRefusal {}

const projectId = z.uuid().describe("project id from list_projects");
const lonlat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const ring = z.array(lonlat).min(3).max(500);
const depotKey = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .describe("the depot's id, or its name when no other depot has it");
const baseVersion = z
  .number()
  .int()
  .min(1)
  .nullable()
  .describe("the version of depots that read_depots or get_project gave; null when none were saved");
const zone = z.strictObject({
  kind: z.enum(["parking", "charging", "maintenance", "reserve", "circulation"]),
  ring: ring.optional().describe("the zone's corners; default the whole outline"),
  angle_deg: z
    .union([z.literal(90), z.literal(60), z.literal(45)])
    .optional()
    .describe("lanes to aisles: 90 straight, 60 or 45 angled; default 90"),
  vehicles_per_lane: z.number().int().min(1).max(20).nullable().optional(),
  vehicle: z
    .string()
    .max(120)
    .nullable()
    .optional()
    .describe(
      "the vehicle key the slots are sized for (read_depots lists them); default the longest of the lines",
    ),
  aisle_width_m: z.number().min(3).max(30).nullable().optional(),
  heading_deg: z
    .number()
    .min(0)
    .max(360)
    .nullable()
    .optional()
    .describe("lane direction, degrees from north"),
});

/** What the depot tools need. */
export interface DepotToolDeps {
  projectRuns: ProjectRunsService;
}

/** Purpose: register the depot tools. */
export function registerDepotTools(h: RunToolHost, d: DepotToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };
  const as = (tool: string): ProjectActor => ({
    ...actor,
    agent: { connectionId: h.connectionId, client: h.clientName, tool },
  });
  const write = {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  } as const;
  const step = async (
    tool: string,
    projectIdArg: string,
    ask: Record<string, unknown> & { action: string },
    base: number | null,
  ) => {
    try {
      const r = await d.projectRuns.depotEdit(as(tool), projectIdArg, ask, base);
      return {
        saved: true,
        kind: "depots",
        version: r.version,
        previous_version: base,
        updated_at: r.updatedAt,
        depots: r.depots,
        ...(r.layout_issues ? { layout_issues: r.layout_issues } : {}),
        note: "Saved. Everyone with the project open sees the change; it is in the project's audit trail.",
      };
    } catch (e) {
      if (e instanceof ConflictException)
        throw new DepotToolError(
          "someone saved the depots since base_version, so nothing was saved; read_depots again and redo the change",
        );
      throw e;
    }
  };

  server.registerTool(
    "read_depots",
    {
      title: "Read depots",
      description:
        "A project's road depots as the depot tool shows them: outline and area, gates, zones, the street lines " +
        "using each with their vehicles, the layout's lanes, and the tool's checks (problems, slots and chargers, " +
        "capacity per vehicle against the fleet, lanes a vehicle cannot drive into or out of, lanes not reached " +
        "from an entrance or to an exit). With sizing, also Dynamic sizing: the area the fleet needs at each " +
        "parking angle. The answer gives the depots' version for changes.",
      inputSchema: {
        project_id: projectId,
        depot: depotKey.optional().describe("one depot; default all"),
        sizing: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run("project:read", async (a: { project_id: string; depot?: string; sizing?: boolean }) => {
      const r = await d.projectRuns.depotEdit(
        actor,
        a.project_id,
        { action: "read", ...(a.depot ? { depot: a.depot } : {}), ...(a.sizing ? { sizing: true } : {}) },
        null,
      );
      return { version: r.version, depots: r.depots };
    }),
  );

  server.registerTool(
    "set_depot",
    {
      title: "Make or change depot",
      description:
        "Make a road depot (no depot given; it needs its outline) or change one, as the depot tool does: name, " +
        "the street modes it takes, its outline, its gates (each snapped to the outline; entrance, exit or both), " +
        "its zones (parking, charging, maintenance, reserve, circulation; a new depot gets one parking zone over " +
        "the whole outline), or area_m2 to shrink or grow the outline about its middle to the area Dynamic sizing " +
        "gives. After a change of outline, gates or zones the depot is laid out again with Auto layout (layout " +
        "keep keeps the lanes still inside; clear removes the layout). The answer gives the depot with the " +
        "tool's checks. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        depot: depotKey.optional(),
        name: z.string().trim().min(1).max(120).optional(),
        modes: z
          .array(z.enum(["bus", "brt", "trolleybus", "intercity_bus"]))
          .min(1)
          .max(4)
          .optional(),
        outline: ring.optional().describe("the depot's corners [longitude, latitude] in order"),
        gates: z
          .array(z.strictObject({ kind: z.enum(["entrance", "exit", "both"]), at: lonlat }))
          .min(1)
          .max(20)
          .optional(),
        zones: z.array(zone).min(1).max(30).optional(),
        area_m2: z.number().min(100).max(1_000_000).optional(),
        layout: z.enum(["auto", "keep", "clear"]).optional(),
      },
      annotations: write,
    },
    run(
      "project:write",
      (a: {
        project_id: string;
        base_version: number | null;
        depot?: string;
        name?: string;
        modes?: string[];
        outline?: [number, number][];
        gates?: { kind: string; at: [number, number] }[];
        zones?: z.infer<typeof zone>[];
        area_m2?: number;
        layout?: string;
      }) => {
        const { project_id, base_version, ...rest } = a;
        const ask = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
        return step("set_depot", project_id, { action: "set", ...ask }, base_version);
      },
    ),
  );

  server.registerTool(
    "change_depot_lane",
    {
      title: "Change depot lane",
      description:
        "Move a lane of a depot's layout so its entry is at a point (keeping its direction and slots), give it " +
        "a number of slots (added or taken at the entry end), or remove it, as the depot tool's lane handles do. " +
        "Lane ids come from read_depots. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        depot: depotKey,
        lane: z.string().trim().min(1).max(120),
        move_to: lonlat.optional(),
        slots: z.number().int().min(1).max(60).optional(),
        remove: z.boolean().optional(),
      },
      annotations: write,
    },
    run(
      "project:write",
      (a: {
        project_id: string;
        base_version: number | null;
        depot: string;
        lane: string;
        move_to?: [number, number];
        slots?: number;
        remove?: boolean;
      }) => {
        const { project_id, base_version, ...rest } = a;
        const ask = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
        return step("change_depot_lane", project_id, { action: "lane", ...ask }, base_version);
      },
    ),
  );

  server.registerTool(
    "remove_depot",
    {
      title: "Remove depot",
      description:
        "Remove a road depot, as the depot tool's Delete does. Lines that used it pick the closest other depot " +
        "their vehicle fits when set to auto. Owners and Editors.",
      inputSchema: { project_id: projectId, base_version: baseVersion, depot: depotKey },
      annotations: { ...write, destructiveHint: true },
    },
    run("project:write", (a: { project_id: string; base_version: number | null; depot: string }) =>
      step("remove_depot", a.project_id, { action: "remove", depot: a.depot }, a.base_version),
    ),
  );
}
