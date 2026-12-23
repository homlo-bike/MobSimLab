import { z } from "zod";
import DEFAULTS from "./defaults.json";
import { type McpToolHost, scenarioId } from "./mcp.host";
import { changeSchema, LIMITS, type ScenarioDoc, summarise, validate } from "./scenario";
import type { ScenariosService } from "./scenarios.service";
import { values } from "./values";

/** Tools that list, read, make, change, check, compare and delete agent scenarios (ADR-0035). */

export interface ScenarioToolDeps {
  scenarios: ScenariosService;
}

/** Purpose: register the scenario tools, in the order agents see them in tools/list. */
export function registerScenarioTools(h: McpToolHost, d: ScenarioToolDeps): void {
  const { server, run, actor, scenario, doc } = h;
  const read = { readOnlyHint: true, openWorldHint: false } as const;

  // ---- Discover -------------------------------------------------------------------------------
  server.registerTool(
    "list_scenarios",
    {
      title: "List scenarios",
      description:
        "The scenarios in the user's MobSimLab workspace, newest change first, with who made them.",
      annotations: read,
    },
    run("project:read", async () => ({
      scenarios: (await d.scenarios.list(h.userId)).map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        origin: s.origin,
        made_by: s.client_name,
        parent_id: s.parent_id,
        version: s.version,
        updated_at: s.updated_at,
      })),
    })),
  );

  server.registerTool(
    "get_scenario",
    {
      title: "Get scenario",
      description:
        "Stops, lines, headways and routing summary of a scenario. Set full to include stop coordinates and route geometry.",
      inputSchema: { scenario_id: scenarioId, full: z.boolean().default(false) },
      annotations: read,
    },
    run("project:read", async ({ scenario_id, full }: { scenario_id: string; full: boolean }) => {
      const s = await d.scenarios.get(h.userId, scenario_id);
      return {
        id: s.id,
        name: s.name,
        description: s.description,
        origin: s.origin,
        made_by: s.client_name,
        version: s.version,
        project_id: s.doc.project_id ?? null,
        summary: summarise(s.doc),
        ...(full
          ? { stops: s.doc.stops, lines: s.doc.lines, routed: s.doc.routed }
          : { stops: s.doc.stops.map((x) => ({ id: x.id, name: x.name, lon: x.lon, lat: x.lat })) }),
      };
    }),
  );

  server.registerTool(
    "get_assumptions",
    {
      title: "Assumptions used by the analyses",
      description:
        "Values per mode (speed, dwell, catchment, stop spacing guidance, recovery, layover, spares) and walk settings, with their assumption-library keys: the library's, or with scenario_id those the scenario's analyses use (its project's, when it is linked to one).",
      inputSchema: { scenario_id: scenarioId.optional() },
      annotations: read,
    },
    run("project:read", async ({ scenario_id }: { scenario_id?: string }) => {
      if (!scenario_id) return DEFAULTS;
      const s = await scenario(scenario_id, "get_assumptions");
      return { project_id: s.doc.project_id ?? null, ...values() };
    }),
  );

  // ---- Scenarios ------------------------------------------------------------------------------
  server.registerTool(
    "create_scenario",
    {
      title: "Create scenario",
      description:
        "Create an agent scenario, empty or as a copy of another scenario. It shows an Agent badge in MobSimLab; a person decides what to adopt.",
      inputSchema: {
        name: z.string().trim().min(1).max(200),
        description: z.string().max(4000).default(""),
        parent_scenario_id: scenarioId.optional().describe("copy this scenario"),
        project_id: z
          .uuid()
          .optional()
          .describe(
            "link to a project from list_projects: the analyses then use its values (Project preferences) instead of the assumption library's",
          ),
      },
      annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    run(
      "scenario:write",
      async (a: { name: string; description: string; parent_scenario_id?: string; project_id?: string }) => {
        const s = await d.scenarios.create(
          actor("create_scenario"),
          a.name,
          a.description,
          a.parent_scenario_id,
          a.project_id,
        );
        return {
          id: s.id,
          version: s.version,
          project_id: s.doc.project_id ?? null,
          summary: summarise(s.doc),
        };
      },
    ),
  );

  server.registerTool(
    "apply_changes",
    {
      title: "Apply changes",
      description:
        "Apply a batch of changes to a scenario atomically (all or nothing): add_stop, move_stop, rename_stop, " +
        "remove_stop, add_line, update_line, remove_line, set_study_area, set_project. Changed lines are routed again. Returns " +
        `the validation findings a planner would see. Limits: ${LIMITS.stops} stops, ${LIMITS.lines} lines.`,
      inputSchema: {
        scenario_id: scenarioId,
        changes: z.array(changeSchema).min(1).max(500),
        expected_version: z
          .number()
          .int()
          .optional()
          .describe("refuse if the scenario moved past this version"),
      },
      annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    run(
      "scenario:write",
      async (a: {
        scenario_id: string;
        changes: z.infer<typeof changeSchema>[];
        expected_version?: number;
      }) => {
        const s = await d.scenarios.apply(
          actor("apply_changes"),
          a.scenario_id,
          a.changes,
          a.expected_version,
        );
        return { version: s.version, summary: summarise(s.doc), findings: validate(s.doc) };
      },
    ),
  );

  server.registerTool(
    "validate_scenario",
    {
      title: "Validate scenario",
      description:
        "The checks the editors show: unused stops, missing service, spacing outliers, routing problems.",
      inputSchema: { scenario_id: scenarioId },
      annotations: read,
    },
    run("project:read", async ({ scenario_id }: { scenario_id: string }) => ({
      findings: validate(await doc(scenario_id)),
    })),
  );

  server.registerTool(
    "diff_scenarios",
    {
      title: "Compare two scenarios' contents",
      description: "Stops and lines added, removed or changed from scenario a to scenario b.",
      inputSchema: { a: scenarioId, b: scenarioId },
      annotations: read,
    },
    run("project:read", async ({ a, b }: { a: string; b: string }) => diff(await doc(a), await doc(b))),
  );

  server.registerTool(
    "delete_agent_scenario",
    {
      title: "Delete agent scenario",
      description:
        "Delete a scenario this same agent connection created. Other scenarios cannot be deleted by agents.",
      inputSchema: { scenario_id: scenarioId },
      annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    run("scenario:write", async ({ scenario_id }: { scenario_id: string }) => {
      await d.scenarios.remove(actor("delete_agent_scenario"), scenario_id);
      return { deleted: scenario_id };
    }),
  );
}

/** Purpose: what changed from scenario a to scenario b. */
export function diff(a: ScenarioDoc, b: ScenarioDoc) {
  const ids = <T extends { id: string }>(x: T[]) => new Map(x.map((v) => [v.id, v]));
  const as = ids(a.stops);
  const bs = ids(b.stops);
  const al = ids(a.lines);
  const bl = ids(b.lines);
  const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
  return {
    stops_added: [...bs.keys()].filter((k) => !as.has(k)),
    stops_removed: [...as.keys()].filter((k) => !bs.has(k)),
    stops_changed: [...bs.keys()].filter((k) => as.has(k) && !same(as.get(k), bs.get(k))),
    lines_added: [...bl.keys()].filter((k) => !al.has(k)),
    lines_removed: [...al.keys()].filter((k) => !bl.has(k)),
    lines_changed: [...bl.keys()]
      .filter((k) => al.has(k) && !same(al.get(k), bl.get(k)))
      .map((k) => {
        const x = al.get(k)!;
        const y = bl.get(k)!;
        return {
          line: k,
          fields: (Object.keys({ ...x, ...y }) as (keyof typeof x)[]).filter((f) => !same(x[f], y[f])),
        };
      }),
  };
}
