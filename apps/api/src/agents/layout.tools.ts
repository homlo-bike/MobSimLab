import { z } from "zod";
import type { ProjectActor } from "../projects/projects.service";
import type { ProjectRunsService } from "../simulation/project-runs";
import type { RunToolHost } from "./run.tools";

/**
 * Agent tools for the GIS tab's street setup: read the streets and junctions of an area as the editor shows them
 * (what OpenStreetMap says about each street and junction, with the project's setups applied), and change a
 * street's or a junction's setup the way the editor does. The bundle (`apps/web/src/server/streetLayout.ts`) reads
 * the streets with the street-routing engine and the junctions and lanes with the street geometry engine.
 */

const projectId = z.uuid().describe("project id from list_projects");
const lonlat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const users = z
  .array(z.enum(["car", "bus", "tram", "bike", "taxi", "walk"]))
  .min(1)
  .max(6);
const section = z.strictObject({
  kind: z.enum(["lane", "parking", "island", "green", "protection"]),
  width: z.number().min(0.3).max(12).describe("metres"),
  users: users.optional().describe("lanes: who may use it; more than one is mixed traffic"),
  dir: z
    .enum(["forward", "backward", "both"])
    .nullable()
    .optional()
    .describe("lanes: which way it runs along the OSM way as drawn; null or both: both ways"),
  style: z
    .string()
    .max(20)
    .nullable()
    .optional()
    .describe(
      "protection: kerb, bollards or planters; island: raised or painted; green: trees, grass or shrubs",
    ),
});

/** Most streets and junctions one piece of a street read gives. */
export const MAX_LAYOUT_PIECE = 500;
/** A street read longer than this, in characters of JSON, says how to read it in pieces. */
export const LAYOUT_PIECE_HINT_CHARS = 60_000;

/** A street read as the bundle gives it (apps/web/src/server/streetLayout.ts `StreetLayoutRead`). */
interface LayoutRead {
  streets: unknown[];
  junctions: unknown[];
  [k: string]: unknown;
}

/**
 * Purpose: a piece of a street read: the streets and the junctions from position `from` on, `count` of each, with
 * how many there are and where the next piece starts; without from and count the whole read, with a note on how to
 * read it in pieces when it is long. Inputs: the read and the piece asked for.
 */
export function layoutPiece(
  read: LayoutRead,
  at: { from?: number; count?: number },
): Record<string, unknown> {
  if (at.from === undefined && at.count === undefined) {
    const chars = JSON.stringify(read).length;
    return chars > LAYOUT_PIECE_HINT_CHARS
      ? {
          ...read,
          note: `This read is ${chars} characters of JSON (${read.streets.length} streets, ${read.junctions.length} junctions); read it in pieces with from and count (for example count 50) to keep each answer small.`,
        }
      : read;
  }
  const start = at.from ?? 0;
  const end = start + (at.count ?? MAX_LAYOUT_PIECE);
  const longest = Math.max(read.streets.length, read.junctions.length);
  return {
    ...read,
    streets: read.streets.slice(start, end),
    junctions: read.junctions.slice(start, end),
    streets_total: read.streets.length,
    junctions_total: read.junctions.length,
    from: start,
    next_from: end < longest ? end : null,
  };
}

/** What the street layout tools need. */
export interface LayoutToolDeps {
  projectRuns: ProjectRunsService;
}

/** Purpose: register the street layout tools. */
export function registerLayoutTools(h: RunToolHost, d: LayoutToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };
  const as = (tool: string): ProjectActor => ({
    ...actor,
    agent: { connectionId: h.connectionId, client: h.clientName, tool },
  });
  const write = {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  } as const;
  const saved = (r: { target: string; version: number; updatedAt: string } & Record<string, unknown>) => ({
    saved: true,
    kind: r.target,
    version: r.version,
    updated_at: r.updatedAt,
    ...(r.street ? { street: r.street } : {}),
    ...(r.junction ? { junction: r.junction } : {}),
    note: "Saved as the street setup editor saves it; road runs, street lines and the lane map use it. Everyone with the project open sees it; it is in the project's audit trail.",
  });

  server.registerTool(
    "read_street_layout",
    {
      title: "Read street layout",
      description:
        "The streets and junctions of an area as the GIS tab's street setup shows them, from OpenStreetMap: each " +
        "street's way id, name, road class, lanes, width, one-way, speed limit, bus and bike lanes, tram rails, " +
        "bridge, tunnel, layer and roundabout, with the project's setup and the values the engines use (and the " +
        "lanes left to right with include_lanes); each junction's OSM nodes and ways, streets, structure, " +
        "roundabout, the control OSM maps (lights, stops) and the control in force. The box may cover at most 16 " +
        "street tiles (about 4 × 4 km). A large box is long: read it in pieces with from and count, which give " +
        "that many streets and that many junctions from position from on, with the totals and next_from.",
      inputSchema: {
        project_id: projectId,
        bbox: z
          .tuple([
            z.number().min(-180).max(180),
            z.number().min(-90).max(90),
            z.number().min(-180).max(180),
            z.number().min(-90).max(90),
          ])
          .describe("[west, south, east, north]"),
        include_lanes: z.boolean().optional().describe("give each street's lanes left to right"),
        from: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("the position of the first street and junction to give (default 0)"),
        count: z
          .number()
          .int()
          .min(1)
          .max(MAX_LAYOUT_PIECE)
          .optional()
          .describe(
            `how many streets and how many junctions to give from from (at most ${MAX_LAYOUT_PIECE})`,
          ),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(
      "project:read",
      async (a: {
        project_id: string;
        bbox: [number, number, number, number];
        include_lanes?: boolean;
        from?: number;
        count?: number;
      }) =>
        layoutPiece(
          (await d.projectRuns.streetLayoutRead(actor, a.project_id, {
            action: "read",
            bbox: a.bbox,
            ...(a.include_lanes ? { include_lanes: true } : {}),
          })) as LayoutRead,
          a,
        ),
    ),
  );

  server.registerTool(
    "set_street_setup",
    {
      title: "Set street setup",
      description:
        "Change how a street is laid out, as the GIS tab's street setup does: one-way, general traffic lanes, a " +
        "bus or bike lane in each direction, separated by a kerb, a tram (own lane or mixed), cars per hour at " +
        "the peaks, or a custom cross section (sections left to right looking along the way, or a template: " +
        "centreBus, tramPeople, protectedBike, tramBus), which replaces the lane fields. null puts a value back to " +
        "OpenStreetMap's; reset removes the whole setup. Name the street by its way id and a point on it from " +
        "read_street_layout. The answer gives the street as the engines now take it, with the editor's notes on " +
        "buses, trams, cyclists and cars. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        way: z.number().int().positive().describe("the street's OSM way id"),
        at: lonlat.describe("a point on the street (read_street_layout gives one)"),
        reset: z.boolean().optional().describe("start from OpenStreetMap again before applying the rest"),
        oneway: z.boolean().nullable().optional(),
        traffic_lanes: z
          .number()
          .int()
          .min(0)
          .max(8)
          .nullable()
          .optional()
          .describe("general traffic lanes over both directions, not counting bus or tram lanes"),
        bus_lane: z.boolean().nullable().optional(),
        bike_lane: z.boolean().nullable().optional(),
        separated: z
          .boolean()
          .nullable()
          .optional()
          .describe("a kerb, barrier or track bed by the bus or tram lane"),
        tram: z.enum(["own_lane", "mixed"]).nullable().optional(),
        cars_morning_peak: z
          .number()
          .min(0)
          .max(8000)
          .nullable()
          .optional()
          .describe("cars an hour each way"),
        cars_evening_peak: z.number().min(0).max(8000).nullable().optional(),
        template: z.enum(["centreBus", "tramPeople", "protectedBike", "tramBus"]).optional(),
        sections: z
          .array(section)
          .min(1)
          .max(30)
          .nullable()
          .optional()
          .describe("null: back to the lane fields"),
      },
      annotations: write,
    },
    run("project:write", async (a: { project_id: string } & Record<string, unknown>) => {
      const ask = Object.fromEntries(Object.entries(a).filter(([k]) => k !== "project_id"));
      return saved(
        await d.projectRuns.streetLayoutChange(as("set_street_setup"), a.project_id, {
          action: "set_street",
          ...ask,
        }),
      );
    }),
  );

  server.registerTool(
    "set_junction_setup",
    {
      title: "Set junction setup",
      description:
        "Change how a junction is controlled, as the GIS tab's junction setup does: traffic lights, a two-way " +
        "stop (main: the OSM ways that go first), an all-way stop or none; zebra crossings where people on foot " +
        "go first, and how many people cross an hour; signal priority for street lines at its lights. null puts a " +
        "part back to what OSM maps; reset removes the setup. Name the junction by a point at it (within 60 m). " +
        "Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        at: lonlat.describe("a point at the junction (read_street_layout gives each junction's)"),
        reset: z.boolean().optional(),
        control: z.enum(["signals", "two_way_stop", "all_way_stop", "none"]).nullable().optional(),
        main: z.array(z.number().int().positive()).max(8).nullable().optional(),
        priority_crossings: z.boolean().nullable().optional(),
        pedestrians_per_hour: z.number().min(0).max(20_000).nullable().optional(),
        signal_priority: z
          .strictObject({
            mode: z.enum(["off", "own"]),
            actions: z
              .array(z.enum(["extend", "early", "insert"]))
              .max(3)
              .optional(),
            detect_m: z.number().min(10).max(1000).optional(),
          })
          .nullable()
          .optional(),
      },
      annotations: write,
    },
    run("project:write", async (a: { project_id: string } & Record<string, unknown>) => {
      const ask = Object.fromEntries(Object.entries(a).filter(([k]) => k !== "project_id"));
      return saved(
        await d.projectRuns.streetLayoutChange(as("set_junction_setup"), a.project_id, {
          action: "set_junction",
          ...ask,
        }),
      );
    }),
  );
}
