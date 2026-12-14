import { ConflictException } from "@nestjs/common";
import { z } from "zod";
import type { ProjectActor, ProjectsService } from "../projects/projects.service";
import type { ProjectRunsService } from "../simulation/project-runs";
import { AgentRefusal } from "./raw";
import type { RunToolHost } from "./run.tools";

/**
 * Agent tools for the rest of the GIS tab (batch 10): signal corridors with their green-wave plans (the bundle's
 * `signalCorridors`, `apps/web/src/server/corridorEdit.ts`), regions drawn by hand and every region's values
 * (as GIS → Regions does), and the values of demand zones (as the Demand section's zone table does).
 */

/** A GIS step refused for the agent. */
export class GisToolError extends AgentRefusal {}

const projectId = z.uuid().describe("project id from list_projects");
const lonlat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const baseVersion = (kind: string) =>
  z
    .number()
    .int()
    .min(1)
    .nullable()
    .describe(`the version of ${kind} that get_project or read_project_data gave; null when none were saved`);

/** A region's values; null clears one, so the sourced data is used again. */
export const regionValues = z.strictObject({
  landUse: z.enum(["residential", "commercial", "industrial", "mixed", "public"]).nullable().optional(),
  landValuePerM2: z.number().min(0).nullable().optional().describe("per m² of floor area, project currency"),
  taxRevenuePerYear: z.number().min(0).nullable().optional().describe("project currency a year"),
  populationDensity: z.number().min(0).nullable().optional().describe("people per km²"),
  jobs: z.number().min(0).nullable().optional().describe("jobs in the whole region"),
  gdpPerCapita: z.number().min(0).nullable().optional().describe("project currency a year"),
  employmentRate: z
    .number()
    .min(0)
    .max(1)
    .nullable()
    .optional()
    .describe("share of all residents with a job"),
});

const count = z.number().min(0).max(10_000_000).nullable().optional();
/** A demand zone's values; null clears one. */
const zoneValues = z.strictObject({
  population: count.describe("residents"),
  workers: count.describe("employed residents"),
  children: count.describe("residents under 15"),
  retail_jobs: count,
  other_jobs: count,
  schools: count,
  universities: count,
  hospitals: count,
  clinics: count,
  tourism: count.describe("tourist attractions and museums"),
  pupils: count.describe("pupils and students enrolled; replaces schools and universities times their sizes"),
  visits: count.describe(
    "visitor trips a weekday; replaces hospitals, clinics and attractions times their visits",
  ),
  parking_cost: count.describe("parking cost at a trip end, project currency"),
  cbd: z.boolean().nullable().optional().describe("a centre zone; null: the job density decides"),
});

/** Purpose: values with a patch applied: null removes a value, undefined keeps it. */
function patched(old: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out = { ...old };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else if (v !== undefined) out[k] = v;
  }
  return out;
}

/** Purpose: a ring closed (first point repeated last), at least three corners. */
function closed(ring: [number, number][]): [number, number][] {
  const r = ring.map(([x, y]) => [Math.round(x * 1e7) / 1e7, Math.round(y * 1e7) / 1e7] as [number, number]);
  const a = r[0]!;
  const b = r[r.length - 1]!;
  if (a[0] !== b[0] || a[1] !== b[1]) r.push([a[0], a[1]]);
  if (r.length < 4) throw new GisToolError("a ring needs at least three corners");
  return r;
}

/** What the GIS tools need. */
export interface GisToolDeps {
  projects: ProjectsService;
  projectRuns?: ProjectRunsService;
}

type Region = {
  id: string;
  name: string;
  ring: [number, number][];
  source: "drawn" | "osm";
  osmId?: string;
  values: Record<string, unknown>;
  /** The planner's notes (reasoning, sources); not used in calculations. */
  note?: string;
};

/** A region's notes, as the agent gives them. */
export const regionNote = z
  .string()
  .max(2000)
  .describe(
    "your notes on this region (reasoning, the sources of its values), shown with the region in GIS → Regions; not used in calculations; an empty text removes them",
  );

/** Purpose: register the GIS tools. */
export function registerGisTools(h: RunToolHost, d: GisToolDeps): void {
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
  const stale = (kind: string) =>
    new GisToolError(
      `someone saved the ${kind} since base_version, so nothing was saved; read it again (get_project gives its version) and redo the change`,
    );

  /** Purpose: change a saved part from the version the agent read. */
  const saveFrom = async <T>(
    tool: string,
    project: string,
    kind: "regions" | "demand",
    base: number | null,
    change: (doc: T | null) => T,
  ) => {
    await d.projects.access(actor, project, "edit");
    const cur = (await d.projects.drawings(actor, project, kind))[kind];
    if ((cur?.version ?? null) !== base) throw stale(kind);
    const doc = change((cur?.doc ?? null) as T | null);
    try {
      const saved = await d.projects.saveDrawing(as(tool), project, kind, doc, base);
      return { saved: true, kind, version: saved.version, previous_version: base };
    } catch (e) {
      if (e instanceof ConflictException) throw stale(kind);
      throw e;
    }
  };

  // ---- Signal corridors ------------------------------------------------------------------------------------
  if (d.projectRuns) {
    const runs = d.projectRuns;
    const corridorKey = z
      .string()
      .trim()
      .min(1)
      .max(120)
      .describe("the corridor's id, or its name when no other has it");
    server.registerTool(
      "read_signal_corridors",
      {
        title: "Read signal corridors",
        description:
          "A project's signal corridors as GIS → Streets → Corridors shows them: the traffic lights in order " +
          "along a street, whose travel the green wave follows (cars at a speed, or a street line's vehicles), " +
          "and the plan: one common cycle (Webster), each junction's green splits and offset, the travel times " +
          "and the green band each way. The answer gives the corridors' version for changes.",
        inputSchema: { project_id: projectId, corridor: corridorKey.optional() },
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      run("project:read", async (a: { project_id: string; corridor?: string }) => {
        const r = await runs.signalCorridors(
          actor,
          a.project_id,
          { action: "read", ...(a.corridor ? { corridor: a.corridor } : {}) },
          null,
        );
        return { version: r.version, corridors: r.corridors };
      }),
    );

    const step = async (
      tool: string,
      project: string,
      ask: Record<string, unknown> & { action: string },
      base: number | null,
    ) => {
      try {
        const r = await runs.signalCorridors(as(tool), project, ask, base);
        return {
          saved: true,
          kind: "signal-corridors",
          version: r.version,
          previous_version: base,
          corridors: r.corridors,
          note: "Saved. Road runs use corridors that are on; everyone with the project open sees the change.",
        };
      } catch (e) {
        if (e instanceof ConflictException) throw stale("signal corridors");
        throw e;
      }
    };

    server.registerTool(
      "set_signal_corridor",
      {
        title: "Make or change signal corridor",
        description:
          "Make a signal corridor (no corridor given; it needs its junctions) or change one, as the corridor " +
          "panel does: the junctions as points in order along the street (each picked as the nearest junction " +
          "within 60 m, with its streets' lanes and peak cars from the street layout), the name, whose travel the " +
          "green wave follows (wave cars at speed_kmh, or line with a street line), the weight of the direction " +
          "from the first junction to the last (0 to 1; 0.5 both alike) and whether road runs use it. The answer " +
          "gives the plan. Owners and Editors.",
        inputSchema: {
          project_id: projectId,
          base_version: baseVersion("signal-corridors"),
          corridor: corridorKey.optional(),
          name: z.string().trim().min(1).max(120).optional(),
          junctions: z.array(lonlat).min(2).max(30).optional(),
          wave: z.enum(["cars", "line"]).optional(),
          speed_kmh: z.number().min(10).max(120).nullable().optional().describe("null: the library's"),
          line: z
            .string()
            .trim()
            .min(1)
            .max(120)
            .nullable()
            .optional()
            .describe("a street line's id or name"),
          weight_a: z.number().min(0).max(1).optional(),
          on: z.boolean().optional(),
        },
        annotations: write,
      },
      run(
        "project:write",
        (a: Record<string, unknown> & { project_id: string; base_version: number | null }) => {
          const { project_id, base_version, ...rest } = a;
          const ask = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
          return step("set_signal_corridor", project_id, { action: "set", ...ask }, base_version);
        },
      ),
    );

    server.registerTool(
      "remove_signal_corridor",
      {
        title: "Remove signal corridor",
        description:
          "Remove a signal corridor; its traffic lights keep their own timing. Owners and Editors.",
        inputSchema: {
          project_id: projectId,
          base_version: baseVersion("signal-corridors"),
          corridor: corridorKey,
        },
        annotations: { ...write, destructiveHint: true },
      },
      run("project:write", (a: { project_id: string; base_version: number | null; corridor: string }) =>
        step(
          "remove_signal_corridor",
          a.project_id,
          { action: "remove", corridor: a.corridor },
          a.base_version,
        ),
      ),
    );
  }

  // ---- Regions ------------------------------------------------------------------------------------------------
  const regionKey = z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("the region's id, or its name when no other has it");
  const findRegion = (regions: Region[], key: string): number => {
    let at = regions.findIndex((r) => r.id === key);
    if (at < 0) {
      const named = regions.flatMap((r, i) =>
        r.name.trim().toLowerCase() === key.trim().toLowerCase() ? [i] : [],
      );
      if (named.length === 1) at = named[0]!;
    }
    if (at < 0)
      throw new GisToolError(
        `no region ${key}; the project's regions: ${regions.map((r) => `${r.id} (${r.name})`).join(", ") || "none"}`,
      );
    return at;
  };

  server.registerTool(
    "add_region",
    {
      title: "Draw region",
      description:
        "Add a region drawn by hand, as GIS → Regions' Draw does: its outline and name, with the values given " +
        "(each one left out keeps the sourced data in the benefit tables). For a place's own outline use " +
        "find_osm_areas and add_osm_region. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion("regions"),
        name: z.string().trim().min(1).max(200),
        ring: z.array(lonlat).min(3).max(2000).describe("the corners [longitude, latitude] in order"),
        values: regionValues.optional(),
        note: regionNote.optional(),
      },
      annotations: write,
    },
    run(
      "project:write",
      async (a: {
        project_id: string;
        base_version: number | null;
        name: string;
        ring: [number, number][];
        values?: Record<string, unknown>;
        note?: string;
      }) => {
        const region: Region = {
          id: `rg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
          name: a.name,
          ring: closed(a.ring),
          source: "drawn",
          values: patched({}, a.values ?? {}),
          ...(a.note?.trim() ? { note: a.note.trim() } : {}),
        };
        const r = await saveFrom<{ regions: Region[] }>(
          "add_region",
          a.project_id,
          "regions",
          a.base_version,
          (doc) => {
            const regions = doc?.regions ?? [];
            if (regions.length >= 500) throw new GisToolError("a project has at most 500 regions");
            return { ...(doc ?? {}), regions: [...regions, region] };
          },
        );
        return {
          ...r,
          region: { id: region.id, name: region.name, values: region.values, note: region.note ?? null },
        };
      },
    ),
  );

  server.registerTool(
    "change_region",
    {
      title: "Change region",
      description:
        "Change a region's name, outline, values or notes, as the region's form does: values given replace those " +
        "kept, null clears one (the sourced data is used again), values left out stay. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion("regions"),
        region: regionKey,
        name: z.string().trim().min(1).max(200).optional(),
        ring: z.array(lonlat).min(3).max(2000).optional(),
        values: regionValues.optional(),
        note: regionNote.optional(),
      },
      annotations: { ...write, idempotentHint: true },
    },
    run(
      "project:write",
      async (a: {
        project_id: string;
        base_version: number | null;
        region: string;
        name?: string;
        ring?: [number, number][];
        values?: Record<string, unknown>;
        note?: string;
      }) => {
        if (a.name === undefined && !a.ring && !a.values && a.note === undefined)
          throw new GisToolError("nothing to change");
        let changed: Region | null = null;
        const r = await saveFrom<{ regions: Region[] }>(
          "change_region",
          a.project_id,
          "regions",
          a.base_version,
          (doc) => {
            const regions = [...(doc?.regions ?? [])];
            const at = findRegion(regions, a.region);
            const old = regions[at]!;
            changed = {
              ...old,
              ...(a.name !== undefined ? { name: a.name } : {}),
              ...(a.ring ? { ring: closed(a.ring) } : {}),
              values: patched(old.values ?? {}, a.values ?? {}),
            };
            if (a.note !== undefined) {
              if (a.note.trim()) changed.note = a.note.trim();
              else delete changed.note;
            }
            regions[at] = changed;
            return { ...(doc ?? {}), regions };
          },
        );
        const c = changed as Region | null;
        return {
          ...r,
          region: c && { id: c.id, name: c.name, source: c.source, values: c.values, note: c.note ?? null },
        };
      },
    ),
  );

  server.registerTool(
    "remove_region",
    {
      title: "Remove region",
      description:
        "Remove a region; the benefit tables use the sourced data there again. Owners and Editors.",
      inputSchema: { project_id: projectId, base_version: baseVersion("regions"), region: regionKey },
      annotations: { ...write, destructiveHint: true },
    },
    run("project:write", (a: { project_id: string; base_version: number | null; region: string }) =>
      saveFrom<{ regions: Region[] }>("remove_region", a.project_id, "regions", a.base_version, (doc) => {
        const regions = [...(doc?.regions ?? [])];
        regions.splice(findRegion(regions, a.region), 1);
        return { ...(doc ?? {}), regions };
      }),
    ),
  );

  // ---- Demand zone values -------------------------------------------------------------------------------------
  server.registerTool(
    "set_zone_values",
    {
      title: "Set demand zone values",
      description:
        "Give demand zones their own values, as the Demand section's zone table does: people, workers, jobs, " +
        "schools, hospitals, visits, parking cost, a centre zone. Zone ids come from export_demand_zones (the " +
        "automatic hexagons, or the project's own zones). Values given replace those kept, null clears one " +
        "(the zone's own data is used again), values left out stay. Owners and Editors; saves demand.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion("demand"),
        zones: z
          .array(z.strictObject({ zone: z.string().trim().min(1).max(64), values: zoneValues }))
          .min(1)
          .max(500),
      },
      annotations: { ...write, idempotentHint: true },
    },
    run(
      "project:write",
      async (a: {
        project_id: string;
        base_version: number | null;
        zones: { zone: string; values: Record<string, unknown> }[];
      }) => {
        type DemandDoc = {
          source: "auto" | "own";
          zones?: { id: string; values: Record<string, unknown> }[];
          autoValues?: Record<string, Record<string, unknown>>;
        } & Record<string, unknown>;
        let set = 0;
        const r = await saveFrom<DemandDoc>(
          "set_zone_values",
          a.project_id,
          "demand",
          a.base_version,
          (doc) => {
            const base: DemandDoc = doc ?? { source: "auto" };
            if (base.source === "own") {
              const zones = [...(base.zones ?? [])];
              for (const z of a.zones) {
                const at = zones.findIndex((x) => x.id === z.zone);
                if (at < 0)
                  throw new GisToolError(
                    `the project's own zones have no zone ${z.zone}; export_demand_zones lists their ids`,
                  );
                zones[at] = { ...zones[at]!, values: patched(zones[at]!.values ?? {}, z.values) };
                set++;
              }
              return { ...base, zones };
            }
            const autoValues = { ...(base.autoValues ?? {}) };
            for (const z of a.zones) {
              if (!/^h\d+\.-?\d+\.-?\d+$/.test(z.zone))
                throw new GisToolError(
                  `${z.zone} is not an automatic zone id (such as h8.12.-4); export_demand_zones lists them`,
                );
              const next = patched(autoValues[z.zone] ?? {}, z.values);
              if (Object.keys(next).length) autoValues[z.zone] = next;
              else delete autoValues[z.zone];
              set++;
            }
            return { ...base, autoValues };
          },
        );
        return { ...r, zones_set: set };
      },
    ),
  );
}
