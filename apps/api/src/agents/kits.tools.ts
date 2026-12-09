import { ConflictException } from "@nestjs/common";
import { z } from "zod";
import type { ProjectActor } from "../projects/projects.service";
import type { ProjectRunsService } from "../simulation/project-runs";
import { AgentRefusal } from "./raw";
import type { RunToolHost } from "./run.tools";

/**
 * Agent tools for the Create tab's plugin tools (ADR-0036 §6): the cable car lines of the straight spans kit and
 * the ferry lines of the water route kit, saved with the project in its "plugin-lines" drawing, and the service
 * zone kit's estimate and simulated day. The bundle's `pluginLineEdit` builds each line as the editors do: the
 * kit's checks, the terrain and buildings under a cable car, the water, bridges, locks and depths around a ferry.
 */

/** A plugin line step refused for the agent. */
export class KitsToolError extends AgentRefusal {}

const projectId = z.uuid().describe("project id from list_projects");
const baseVersion = z
  .number()
  .int()
  .min(1)
  .nullable()
  .describe("the plugin lines' version read_plugin_lines gave; null when none was saved");
const point = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]).describe("[lon, lat]");
const tool = z.string().min(1).max(120).describe("the plugin tool's id from read_plugin_lines");
const line = z
  .string()
  .min(1)
  .max(160)
  .optional()
  .describe("the line's key from read_plugin_lines; absent: the tool's first line; \"new\": another line");

/** What the plugin line tools need. */
export interface KitsToolDeps {
  projectRuns: ProjectRunsService;
}

/** Purpose: register the plugin line tools. */
export function registerKitsTools(h: RunToolHost, d: KitsToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };
  const clean = (o: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

  /** Purpose: change the plugin lines from the version read and save them. */
  const step = async (
    name: string,
    project: string,
    ask: Record<string, unknown> & { action: string },
    base: number | null,
  ) => {
    try {
      const r = await d.projectRuns.pluginLineEdit(
        { ...actor, agent: { connectionId: h.connectionId, client: h.clientName, tool: name } },
        project,
        ask,
        base,
      );
      return { saved: true, kind: "plugin-lines", previous_version: base, ...r };
    } catch (e) {
      if (e instanceof ConflictException)
        throw new KitsToolError(
          "someone saved the plugin lines since base_version, so nothing was saved; read_plugin_lines again and redo the change",
        );
      throw e;
    }
  };

  server.registerTool(
    "read_plugin_lines",
    {
      title: "Read plugin lines",
      description:
        "The Create tab's plugin tools the project has on (cable car, ferry, service zone…), each with its kit, " +
        "modes and the systems or vessel types a mode offers, and the cable car and ferry lines saved with the " +
        "project, each built now as its editor shows it: stations or piers, towers and clearances, running time, " +
        "headway, capacity, cabins or vessels, and the kit's findings. Give line for one line only. The answer " +
        "gives the plugin lines' version for changes.",
      inputSchema: { project_id: projectId, line: z.string().min(1).max(160).optional() },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run("project:read", (a: { project_id: string; line?: string }) =>
      d.projectRuns.pluginLineEdit(
        actor,
        a.project_id,
        clean({ action: "read", line: a.line }) as never,
        null,
      ),
    ),
  );

  server.registerTool(
    "set_cable_car_line",
    {
      title: "Draw or change a cable car line",
      description:
        "Draw or change a line of a straight spans tool (cable car, aerial tramway…) as its editor does, and save " +
        "it with the project. Stations are given in order and replace the line's (the ends are terminals; a " +
        "station within 60 m of one of the tool's other lines becomes that station). Towers are placed " +
        "automatically within the longest span and keep the clearance over the terrain and OpenStreetMap " +
        "buildings, or are given per section. Fields left out keep the line's; null puts a setting back to the " +
        "plugin's value. The answer is the line built, with the kit's findings. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        tool,
        line,
        name: z.string().max(120).optional(),
        mode: z.string().max(120).optional().describe("a mode of the tool; default its first"),
        system: z.string().max(120).optional().describe("the mode's system, from read_plugin_lines"),
        stations: z
          .array(
            z.strictObject({
              name: z.string().max(120).optional(),
              lonlat: point,
              kind: z.enum(["intermediate", "angle"]).optional(),
              boarding: z.boolean().optional(),
              elevation_m: z
                .number()
                .nullable()
                .optional()
                .describe("typed height; absent: from the terrain"),
            }),
          )
          .max(100)
          .optional(),
        towers: z
          .array(
            z
              .array(
                z.strictObject({
                  at_m: z.number().min(0).describe("metres from the section's first station"),
                  height_m: z.number().nullable().optional(),
                }),
              )
              .max(200)
              .nullable(),
          )
          .max(99)
          .optional()
          .describe("per section: null for automatic towers, else the towers"),
        line_speed_ms: z.number().nullable().optional(),
        cabin_interval_s: z.number().nullable().optional(),
        max_span_m: z.number().nullable().optional(),
        terrain: z.boolean().optional().describe("false: typed heights only, no terrain or buildings"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    run(
      "project:write",
      (a: Record<string, unknown> & { project_id: string; base_version: number | null }) => {
        const { project_id, base_version, ...rest } = a;
        return step(
          "set_cable_car_line",
          project_id,
          clean({ action: "set_cable_car", ...rest }) as never,
          base_version,
        );
      },
    ),
  );

  server.registerTool(
    "set_ferry_line",
    {
      title: "Draw or change a ferry line",
      description:
        "Draw or change a line of a water route tool (ferry…) as its editor does, and save it with the project. " +
        "Piers replace the line's (a pier within 60 m of one of the tool's other lines becomes that pier); " +
        "without calls the line calls at the piers in order. A call names a pier by its number from 0 and the " +
        "points the route passes on the way there. Speed zones limit the speed inside an outline. The line is " +
        "checked against OpenStreetMap water, bridges and locks and GEBCO depths. Fields left out keep the " +
        "line's; null puts a setting back to the plugin's value. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        tool,
        line,
        name: z.string().max(120).optional(),
        mode: z.string().max(120).optional(),
        vessel: z.string().max(120).optional().describe("the mode's vessel type, from read_plugin_lines"),
        piers: z
          .array(
            z.strictObject({
              name: z.string().max(120).optional(),
              lonlat: point,
              berths: z.number().int().min(1).max(50).optional(),
              gangways: z.number().int().min(1).max(20).optional(),
            }),
          )
          .max(100)
          .optional(),
        calls: z
          .array(z.strictObject({ pier: z.number().int().min(0), via: z.array(point).max(500).optional() }))
          .max(200)
          .optional(),
        speed_zones: z
          .array(
            z.strictObject({
              name: z.string().max(120).optional(),
              ring: z.array(point).min(3).max(500),
              max_kn: z.number(),
            }),
          )
          .max(50)
          .optional(),
        headway_min: z.number().optional(),
        layover_s: z.number().nullable().optional(),
        pax_per_call: z.number().nullable().optional(),
        speed_kn: z.number().nullable().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    run(
      "project:write",
      (a: Record<string, unknown> & { project_id: string; base_version: number | null }) => {
        const { project_id, base_version, ...rest } = a;
        return step(
          "set_ferry_line",
          project_id,
          clean({ action: "set_ferry", ...rest }) as never,
          base_version,
        );
      },
    ),
  );

  server.registerTool(
    "remove_plugin_line",
    {
      title: "Remove a plugin line",
      description:
        "Remove a cable car or ferry line from the project, as the line list's Delete does. Owners and Editors.",
      inputSchema: { project_id: projectId, base_version: baseVersion, line: z.string().min(1).max(160) },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    run("project:write", (a: { project_id: string; base_version: number | null; line: string }) =>
      step("remove_plugin_line", a.project_id, { action: "remove", line: a.line }, a.base_version),
    ),
  );

  server.registerTool(
    "estimate_service_zone",
    {
      title: "Estimate a service zone",
      description:
        "The service zone tool's estimate for an on-demand zone: vehicles needed, busy share, wait, ride and " +
        "door-to-door time, the day's requests, vehicle hours and kilometres, and the kit's findings; with " +
        "simulate, also one simulated service day trip by trip (Simulate the day). The page keeps a zone on the " +
        "device that drew it, so nothing is saved.",
      inputSchema: {
        project_id: projectId,
        tool,
        mode: z.string().max(120).optional(),
        ring: z.array(point).min(3).max(500).describe("the zone's outline"),
        requests_per_hour: z.number().min(0),
        fleet: z.number().int().min(0),
        from: z
          .string()
          .regex(/^\d{1,2}:\d{2}$/)
          .describe("start of service, HH:MM"),
        to: z
          .string()
          .regex(/^\d{1,2}:\d{2}$/)
          .describe("end of service, HH:MM"),
        simulate: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run("project:read", (a: Record<string, unknown> & { project_id: string }) => {
      const { project_id, ...rest } = a;
      return d.projectRuns.pluginLineEdit(
        actor,
        project_id,
        clean({ action: "zone", ...rest }) as never,
        null,
      );
    }),
  );
}
