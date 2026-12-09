import { z } from "zod";
import { kindWhere, type LiveHub } from "../collab/live.hub";
import type { Where } from "../collab/live.types";
import type { Database } from "../db/database";
import type { ProjectsService } from "../projects/projects.service";
import type { AgentPrincipal } from "./oauth.service";

/**
 * Agents shown live in projects (ADR-0035): each tool call an agent makes in a project shows the agent to everyone
 * who has the project open, like a person, with where its tool works on the page and which tool it called; the
 * drawings it saves name it (projects.service `saveDrawing`).
 */

/** The tab and view a tool works in on the page, by the first pattern its name matches. */
const TOOL_WHERE: [RegExp, string, string | null][] = [
  [
    /noise|other_project_layer|signal_corridor|region|population|map_data|street_setup|junction_setup|import_/,
    "gis",
    null,
  ],
  [/rail/, "create", "rail"],
  [/street_line|street_layout/, "create", "street"],
  [/depot/, "create", "depots"],
  [/cable_car|ferry|plugin_line|service_zone/, "create", null],
  [/story/, "story", null],
  [/schematic/, "schematic", null],
  [/road_run/, "simulator", "road"],
  [/calendar_run/, "simulator", "calendar"],
  [/demand_run|_run\b|^start_run|sweep|rerun|cancel_run|list_runs|run_status|run_file/, "simulator", null],
  [/table|appraisal|fare|cost|benefit/, "tables", null],
  [/project_values|fleet|vehicles|project_plugin|design_rules/, "preferences", null],
];

/** Purpose: where on the page a tool works, from its name and, for edits of a saved part, the part's kind. */
export function toolWhere(tool: string, args: Record<string, unknown>): Where | null {
  if (typeof args.kind === "string") {
    const w = kindWhere(args.kind);
    if (w) return w;
  }
  const hit = TOOL_WHERE.find(([re]) => re.test(tool));
  return hit ? { tab: hit[1], view: hit[2], object: null, shape: null } : null;
}

const call = z.object({
  method: z.literal("tools/call"),
  params: z.object({
    name: z.string().max(100),
    arguments: z.object({ project_id: z.uuid() }).passthrough(),
  }),
});

/**
 * Purpose: show the agent in each project its tool calls name, where the person it works for may read it.
 * Inputs: the hub, the database (the person's name), the projects service, the connection and the MCP message
 * or batch. Side effects: `LiveHub.agentActive`; never throws (presence must not fail a call).
 */
export async function showAgentAt(
  hub: LiveHub | undefined,
  db: Database,
  projects: ProjectsService,
  p: AgentPrincipal,
  body: unknown,
): Promise<void> {
  if (!hub) return;
  try {
    const calls = ([body] as unknown[]).flat().flatMap((m) => {
      const r = call.safeParse(m);
      return r.success ? [r.data.params] : [];
    });
    if (!calls.length) return;
    const user = await db
      .selectFrom("iam.user")
      .select("display_name")
      .where("id", "=", p.userId)
      .executeTakeFirst();
    for (const c of calls) {
      const projectId = c.arguments.project_id;
      try {
        await projects.authorize(
          { userId: p.userId, role: p.role, ipHash: null, requestId: null },
          projectId,
          "read",
        );
      } catch {
        continue;
      }
      hub.agentActive(projectId, {
        connectionId: p.connectionId,
        client: p.clientName,
        userId: p.userId,
        name: user?.display_name ?? null,
        tool: c.name,
        where: toolWhere(c.name, c.arguments),
      });
    }
  } catch {
    // Presence is a courtesy: a failure here leaves the call alone.
  }
}
