import { ConflictException } from "@nestjs/common";
import { z } from "zod";
import type { ProjectActor } from "../projects/projects.service";
import type { ProjectRunsService } from "../simulation/project-runs";
import { AgentRefusal } from "./raw";
import type { RunToolHost } from "./run.tools";

/**
 * Agent tools for the Schematic tab: the network diagram's stations where the layout puts them, and the planner's
 * edits (moved stations, label places, name rotation, statuses, tariff zones and landmarks, the toolbar's
 * switches), through the bundle's `schematicEdit` (`apps/web/src/server/schematicEdit.ts`).
 */

/** A schematic step refused for the agent. */
export class SchematicToolError extends AgentRefusal {}

const projectId = z.uuid().describe("project id from list_projects");
const pt = z.tuple([z.number(), z.number()]);
const station = z.string().max(300);

/** What the schematic tools need. */
export interface SchematicToolDeps {
  projectRuns: ProjectRunsService;
}

/** Purpose: register the Schematic tab's tools. */
export function registerSchematicTools(h: RunToolHost, d: SchematicToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };

  server.registerTool(
    "read_schematic",
    {
      title: "Read schematic",
      description:
        "The Schematic tab's network diagram: each station (key, name, lines) where the layout puts it, in metres " +
        "east and north of the diagram's origin, whether the planner moved it, its label place (0–7 clockwise " +
        "from east), name rotation and statuses; the lines; the tariff zones and landmarks; the toolbar's " +
        "switches; and unit_m, the typical section length the diagram steps in. search filters stations by name " +
        "or line. export_schematic_map in png shows the diagram. The answer gives the schematic's version.",
      inputSchema: { project_id: projectId, search: z.string().max(80).optional() },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run("project:read", (a: { project_id: string; search?: string }) =>
      d.projectRuns.schematicEdit(
        actor,
        a.project_id,
        { action: "read", ...(a.search ? { search: a.search } : {}) },
        null,
      ),
    ),
  );

  server.registerTool(
    "change_schematic",
    {
      title: "Change schematic",
      description:
        "Change the network diagram as the Schematic tab does: move stations (by key or name) to [x, y] metres " +
        "from the origin, or back to the layout with null; label places 0–7; name rotation (−90 to 90); station " +
        "statuses (central_station, bus_station, airport, seaport, park_and_ride, hospital, university, stadium, " +
        "closed, under_construction); the switches (straighten, curves, snap, symbols, features, water, " +
        "straightRivers, showAreas); label_size; long_run (0, 2, 3 or 5 typical sections; 0 keeps ground " +
        "lengths); hidden_layers (bus, brt, tram, metro, regional, long_distance, other); tariff zones and " +
        "landmarks (add without id, change with id; corners in metres from the origin); or reset every moved " +
        "station and label. The other stations are laid out again around moved ones. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: z
          .number()
          .int()
          .min(1)
          .nullable()
          .describe("the schematic's version read_schematic gave; null when none was saved"),
        move: z.record(station, pt.nullable()).optional(),
        labels: z.record(station, z.number().int().min(0).max(7).nullable()).optional(),
        rotate: z.record(station, z.number().min(-90).max(90).nullable()).optional(),
        statuses: z.record(station, z.array(z.string().max(40)).max(10).nullable()).optional(),
        switches: z.record(z.string().max(40), z.boolean()).optional(),
        label_size: z.number().nullable().optional(),
        long_run: z.number().int().nullable().optional(),
        hidden_layers: z.array(z.string().max(40)).max(10).optional(),
        areas: z
          .array(
            z.strictObject({
              id: z.string().max(64).optional(),
              name: z.string().max(80).optional(),
              kind: z.enum(["zone", "landmark"]).optional(),
              color: z.string().max(7).optional().describe("#rrggbb"),
              points: z.array(pt).min(3).max(500).optional(),
            }),
          )
          .max(50)
          .optional(),
        remove_areas: z.array(z.string().max(64)).max(200).optional(),
        reset: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    run(
      "project:write",
      async (a: Record<string, unknown> & { project_id: string; base_version: number | null }) => {
        const { project_id, base_version, ...rest } = a;
        const ask = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
        try {
          const r = await d.projectRuns.schematicEdit(
            {
              ...actor,
              agent: { connectionId: h.connectionId, client: h.clientName, tool: "change_schematic" },
            },
            project_id,
            { action: "set", ...ask },
            base_version,
          );
          return { saved: true, kind: "schematic", previous_version: base_version, ...r };
        } catch (e) {
          if (e instanceof ConflictException)
            throw new SchematicToolError(
              "someone saved the schematic since base_version, so nothing was saved; read_schematic again and redo it",
            );
          throw e;
        }
      },
    ),
  );
}
