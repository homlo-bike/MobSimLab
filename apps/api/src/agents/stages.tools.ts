import { z } from "zod";
import type { ProjectActor } from "../projects/projects.service";
import type { ProjectRunsService } from "../simulation/project-runs";
import type { RunToolHost } from "./run.tools";

/**
 * Agent tools for the project's scenarios (ADR-0051): every object of the network belongs to one scenario or more,
 * and the railway tools work in one of them (their scenario input). These list, create and rename the scenarios as
 * Project preferences → Scenarios does, through the bundle's `scenarioEdit` (`apps/web/src/server/scenarioEdit.ts`).
 */

const projectId = z.uuid().describe("project id from list_projects");

/** What the scenario tools need. */
export interface StageToolDeps {
  projectRuns: ProjectRunsService;
}

/** Purpose: register the project scenario tools. */
export function registerStageTools(h: RunToolHost, d: StageToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };
  const answer = (r: Awaited<ReturnType<ProjectRunsService["projectScenarios"]>>) => ({
    scenarios: r.scenarios,
    base: r.base,
    ...(r.made ? { made: r.made } : {}),
    ...(r.saved.length ? { saved: r.saved } : {}),
    note:
      "The scenarios in the project's order; the railway tools take one as scenario, and an object built in a " +
      "scenario there also belongs to every scenario after it. Objects without their own list belong to base.",
  });

  server.registerTool(
    "list_project_scenarios",
    {
      title: "List project scenarios",
      description:
        "The project's scenarios (stages) in their order, as Project preferences → Scenarios lists them: each " +
        "one's id, name and whether it is archived, and the base scenario that objects without their own list " +
        "belong to. Every project has at least one. Each station, track, switch, signal, yard and service line of " +
        "the railway lists the scenarios it belongs to in its scenarios field (read_project_data railway).",
      inputSchema: { project_id: projectId },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run("project:read", async (a: { project_id: string }) =>
      answer(await d.projectRuns.projectScenarios(actor, a.project_id, { action: "list" })),
    ),
  );

  server.registerTool(
    "create_project_scenario",
    {
      title: "Create project scenario",
      description:
        "Add a scenario (stage) to the project, last in the order, as Project preferences → Scenarios does: " +
        "empty, or with every object of copy_from (railway, street lines, cable car and ferry lines, depots, " +
        "street and junction setups), which then belong to both. Owners and Editors; saves each drawing the copy " +
        "changes, then the list.",
      inputSchema: {
        project_id: projectId,
        name: z.string().trim().min(1).max(120),
        copy_from: z
          .string()
          .min(1)
          .max(64)
          .nullable()
          .optional()
          .describe("the scenario whose objects the new one starts with; absent or null: it starts empty"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    run("project:write", async (a: { project_id: string; name: string; copy_from?: string | null }) =>
      answer(
        await d.projectRuns.projectScenarios(
          {
            ...actor,
            agent: { connectionId: h.connectionId, client: h.clientName, tool: "create_project_scenario" },
          },
          a.project_id,
          { action: "create", name: a.name, ...(a.copy_from ? { copy_from: a.copy_from } : {}) },
        ),
      ),
    ),
  );

  server.registerTool(
    "rename_project_scenario",
    {
      title: "Rename project scenario",
      description: "Rename one of the project's scenarios (stages). Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        scenario: z.string().min(1).max(64).describe("the scenario's id, from list_project_scenarios"),
        name: z.string().trim().min(1).max(120),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    run("project:write", async (a: { project_id: string; scenario: string; name: string }) =>
      answer(
        await d.projectRuns.projectScenarios(
          {
            ...actor,
            agent: { connectionId: h.connectionId, client: h.clientName, tool: "rename_project_scenario" },
          },
          a.project_id,
          { action: "rename", scenario: a.scenario, name: a.name },
        ),
      ),
    ),
  );
}
