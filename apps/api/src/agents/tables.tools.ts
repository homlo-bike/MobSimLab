import { ConflictException } from "@nestjs/common";
import { z } from "zod";
import type { ProjectActor } from "../projects/projects.service";
import type { ProjectRunsService } from "../simulation/project-runs";
import { AgentRefusal } from "./raw";
import type { RunToolHost } from "./run.tools";

/**
 * Agent tools for the Tables tab's own settings: the cost tables' country, the fare tables' structure and values,
 * the benefit tables' formulas and own boardings, and the appraisal's own multi-criteria criteria and base
 * scenario, through the bundle's `tableSettings` (`apps/web/src/server/tableSettings.ts`).
 */

/** A Tables settings step refused for the agent. */
export class TablesToolError extends AgentRefusal {}

const projectId = z.uuid().describe("project id from list_projects");

/** What the Tables settings tools need. */
export interface TablesToolDeps {
  projectRuns: ProjectRunsService;
}

/** Purpose: register the Tables tab's settings tools. */
export function registerTablesTools(h: RunToolHost, d: TablesToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };

  server.registerTool(
    "read_table_settings",
    {
      title: "Read table settings",
      description:
        "The Tables tab's own settings with each one's version: the cost tables' country (null: the project's " +
        "own), the fare tables' structure and the project's fare values (with every fare value's key, label, " +
        "unit and library range), the benefit tables' formulas (default, the project's own, the variables each " +
        "may use) and own weekday boardings per station, and the appraisal's built-in and own multi-criteria " +
        "criteria and the base scenario. The get_*_tables tools give the tables themselves.",
      inputSchema: { project_id: projectId },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run("project:read", ({ project_id }: { project_id: string }) =>
      d.projectRuns.tableSettings(actor, project_id, { action: "read" }, null),
    ),
  );

  server.registerTool(
    "set_table_settings",
    {
      title: "Set table settings",
      description:
        "Change one table's own settings as its panel in the Tables tab does. costs: country (ISO alpha-3, or " +
        "null for the project's own; Project preferences → Country and prices, where set_project_values " +
        "sets the PPP, exchange rate and price rise). fares: structure (flat, zonal, distance) and values by key (null: the " +
        "library's). benefits: formulas by id (null: the default; checked as the editor checks them) and " +
        "boardings by station or stop name (null: worked out again). appraisal: own criteria (add without id; " +
        "name, weight, higher is better, scores by line name), remove_criteria, and base (a saved scenario's " +
        "name, or null). base_version is that table's version from read_table_settings. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        table: z.enum(["costs", "fares", "benefits", "appraisal"]),
        base_version: z
          .number()
          .int()
          .min(1)
          .nullable()
          .describe("the table's version; null when none was saved"),
        country: z.string().max(3).nullable().optional(),
        structure: z.enum(["flat", "zonal", "distance"]).optional(),
        values: z.record(z.string().max(60), z.number().nullable()).optional(),
        formulas: z.record(z.string().max(40), z.string().max(2000).nullable()).optional(),
        boardings: z.record(z.string().max(300), z.number().nullable()).optional(),
        criteria: z
          .array(
            z.strictObject({
              id: z.string().max(40).optional(),
              name: z.string().max(120).optional(),
              weight: z.number().min(0).optional(),
              higher: z.boolean().optional(),
              scores: z.record(z.string().max(200), z.number()).optional(),
            }),
          )
          .max(30)
          .optional(),
        remove_criteria: z.array(z.string().max(40)).max(30).optional(),
        base: z.string().max(200).nullable().optional(),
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
      async (
        a: Record<string, unknown> & { project_id: string; base_version: number | null; table: string },
      ) => {
        const { project_id, base_version, ...rest } = a;
        const ask = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
        if (a.table === "costs" && !("country" in ask)) throw new TablesToolError("costs needs country");
        try {
          const r = await d.projectRuns.tableSettings(
            {
              ...actor,
              agent: { connectionId: h.connectionId, client: h.clientName, tool: "set_table_settings" },
            },
            project_id,
            { action: "set", ...ask },
            base_version,
          );
          return { saved: true, kind: a.table, previous_version: base_version, ...r };
        } catch (e) {
          if (e instanceof ConflictException)
            throw new TablesToolError(
              `someone saved the ${a.table} settings since base_version, so nothing was saved; read_table_settings again and redo it`,
            );
          throw e;
        }
      },
    ),
  );
}
