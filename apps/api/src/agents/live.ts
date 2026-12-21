import { z } from "zod";
import { type AgentAt, kindWhere, type LiveHub } from "../collab/live.hub";
import { MAX_SHAPE_BYTES, type Where } from "../collab/live.types";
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

/** At most this many places of a call's arguments are outlined. */
const MAX_PLACES = 200;

type Position = [number, number];
const isLon = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && Math.abs(x) <= 180;
const isLat = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && Math.abs(x) <= 90;

/**
 * Purpose: where on the map a tool call works, from the places in its arguments: `{lon, lat}` objects, `[lon, lat]`
 * pairs (stops, points, rings) and `bbox` corners, as an outline the page shows in the agent's colour and zooms to.
 * Null when the call names no place.
 */
export function argsShape(args: Record<string, unknown>): Where["shape"] {
  const points: Position[] = [];
  const boxes: [number, number, number, number][] = [];
  const walk = (v: unknown, key: string, depth: number): void => {
    if (depth > 8 || points.length > 5000) return;
    if (Array.isArray(v)) {
      if (v.length === 2 && isLon(v[0]) && isLat(v[1])) points.push([v[0], v[1]]);
      else if (
        /bbox/i.test(key) &&
        v.length === 4 &&
        isLon(v[0]) &&
        isLat(v[1]) &&
        isLon(v[2]) &&
        isLat(v[3])
      )
        boxes.push([v[0], v[1], v[2], v[3]]);
      else for (const x of v) walk(x, key, depth + 1);
      return;
    }
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      const lon = o.lon ?? o.lng ?? o.longitude;
      const lat = o.lat ?? o.latitude;
      if (isLon(lon) && isLat(lat)) points.push([lon, lat]);
      for (const [k, x] of Object.entries(o)) if (typeof x === "object") walk(x, k, depth + 1);
    }
  };
  walk(args, "", 0);
  if (!points.length && !boxes.length) return null;
  const round = (p: Position): Position => [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6];
  // Every n-th place of a long list, so the outline spans all of it.
  const step = Math.ceil(points.length / Math.max(1, MAX_PLACES - boxes.length));
  const features = [
    ...boxes.slice(0, MAX_PLACES).map(([w, s, e, n]) => ({
      type: "Feature" as const,
      properties: {},
      geometry: {
        type: "Polygon" as const,
        coordinates: [
          [
            [w, s],
            [e, s],
            [e, n],
            [w, n],
            [w, s],
          ].map((p) => round(p as Position)),
        ] as unknown,
      },
    })),
    ...points
      .filter((_, i) => i % step === 0)
      .slice(0, MAX_PLACES - Math.min(boxes.length, MAX_PLACES))
      .map((p) => ({
        type: "Feature" as const,
        properties: {},
        geometry: { type: "Point" as const, coordinates: round(p) as unknown },
      })),
  ];
  const shape = { type: "FeatureCollection" as const, features };
  return Buffer.byteLength(JSON.stringify(shape)) <= MAX_SHAPE_BYTES ? shape : null;
}

/** Purpose: where a tool call works: its tab and view, and the places its arguments name. */
export function placeOf(tool: string, args: Record<string, unknown>): Pick<AgentAt, "where" | "shape"> {
  const w = toolWhere(tool, args);
  const shape = argsShape(args);
  return { where: w ? { ...w, shape } : null, shape };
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
      // A session works in its own projects only; a call naming another is refused and shows nowhere.
      if (p.sessionProjects !== undefined && !(p.sessionProjects ?? []).includes(projectId)) continue;
      // Nor does a connection its person blocked from the project (Connected agents: no access).
      if ((p.projectAccess?.[projectId] ?? p.defaultAccess ?? "write") === "none") continue;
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
        ...placeOf(c.name, c.arguments),
      });
    }
  } catch {
    // Presence is a courtesy: a failure here leaves the call alone.
  }
}
