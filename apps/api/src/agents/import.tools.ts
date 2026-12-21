import { z } from "zod";
import type { GeodataService } from "../geodata/geodata.service";
import type { BenefitsService } from "../benefits/benefits.service";
import { factKey, type ProjectDataCache } from "../projects/data-cache";
import type { ProjectActor, ProjectsService } from "../projects/projects.service";
import type { ProjectRunsService } from "../simulation/project-runs";
import { uploadMeta } from "../population/uploads";
import {
  importRequest,
  layerDetails,
  populationSettings,
  type PopulationLayersService,
} from "../population/layers.service";
import { AgentRefusal } from "./raw";
import { agentToolSlots } from "./tool-slots";
import { agentAccess } from "./agent-call";
import { agentFile, type FileFetchOptions, readAgentFile, streamAgentFile } from "./agent-file";
import type { RunToolHost } from "./run.tools";
import { regionNote } from "./gis.tools";

/**
 * Agent tools that import data into a project the way the GIS tab does (batch 6): OpenStreetMap and elevation
 * for the project area (Overpass, Geofabrik, Copernicus GLO-30, or the planner's own .osm.pbf or GeoTIFF), and
 * population layers (WorldPop, GHSL, or the planner's own GeoTIFF, GeoJSON or CSV), and the files the other panels
 * import (GTFS feeds, railway tracks, demand zones, destinations, observed and traffic counts, a car matrix, own
 * vehicles), read with the panels' own readers in the bundle. Files come in the call or as a
 * public https link (`agent-file.ts`). The services check the role (Owners and Editors import) and the limits, as
 * for the page.
 */

/** An import an agent asked for wrongly. */
export class ImportToolError extends AgentRefusal {}

const projectId = z.uuid().describe("project id from list_projects");
const importId = z.uuid().describe("the import's id, from get_map_data_status or the tool that started it");
/** A layer's details to change: only the ones given (no defaults, which would blank the others). */
const detailsPatch = z.strictObject({
  name: z.string().trim().min(1).max(200).optional(),
  licence: z.string().trim().max(500).optional(),
  sourceUrl: z.string().trim().max(2000).optional(),
  citation: z.string().trim().max(2000).optional(),
  confidence: z.enum(["high", "medium", "low"]).optional(),
  referenceYear: z.number().int().min(1800).max(2200).nullable().optional(),
});
const layerId = z.uuid().describe("the population layer's id, from list_population_layers");

/** What the import tools need. */
export interface ImportToolDeps {
  geodata?: GeodataService;
  layers?: PopulationLayersService;
  /** File imports read by the page's own readers (`importFiles.ts` in the bundle). */
  projectRuns?: ProjectRunsService;
  /** Regions from OpenStreetMap areas (GIS → Regions), kept with the project's facts as the page keeps them. */
  regions?: { benefits: BenefitsService; projects: ProjectsService; kept?: ProjectDataCache };
  /** Downloads of links (tests give their own fetch). */
  files?: FileFetchOptions;
  /** Who may import into a project, checked before a link is downloaded. */
  projects?: Pick<ProjectsService, "access">;
}

/** Purpose: register the import tools. */
export function registerImportTools(h: RunToolHost, d: ImportToolDeps): void {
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
    openWorldHint: true,
  } as const;
  const remove = { ...write, destructiveHint: true, openWorldHint: false } as const;
  const files = d.files ?? {};
  /**
   * Purpose: refuse an import into a project the caller may not change before its file is downloaded: the
   * services check again, but only after a link of up to gigabytes was read (code review 2026-12-21, M7).
   */
  const mayImport = async (project: string): Promise<void> => {
    await d.projects?.access(actor, project, "edit");
  };
  /**
   * Purpose: hand a downloaded stream to an import, and close the download when the import refuses it. The import
   * mostly waits for the download, so the call gives its tool slot to other agents meanwhile (M8).
   */
  const consume = async <T>(body: NodeJS.ReadableStream & { destroy(): void }, use: () => Promise<T>) => {
    try {
      return await agentToolSlots.outside(use);
    } finally {
      // Read to the end by a successful import; a refused one leaves the download open otherwise (M7).
      body.destroy();
    }
  };

  if (d.geodata) {
    const geodata = d.geodata;
    server.registerTool(
      "get_map_data_status",
      {
        title: "Map data status",
        description:
          "What the GIS tab's Map data panel shows for a project: the project area, the current and latest " +
          "OpenStreetMap and elevation imports (with their status, while queued or running too) and whether they " +
          "still cover the area, the import method suggested for its size, and the limits.",
        inputSchema: { project_id: projectId },
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      run("project:read", ({ project_id }: { project_id: string }) => geodata.status(actor, project_id)),
    );

    server.registerTool(
      "import_osm",
      {
        title: "Import OpenStreetMap",
        description:
          "Import OpenStreetMap for the project area, as the Map data panel does: from Overpass (areas up to the " +
          "Overpass limit), from the Geofabrik extracts of the countries it lies in, or from an .osm.pbf file (in " +
          "the call or a public link, such as a Geofabrik or BBBike extract). The import runs in the background; " +
          "follow it with get_map_data_status. It replaces the project's earlier OpenStreetMap import when done. " +
          "Owners and Editors.",
        inputSchema: {
          project_id: projectId,
          source: z
            .enum(["overpass", "geofabrik", "file"])
            .describe("get_map_data_status suggests overpass or geofabrik for the area's size"),
          file: agentFile("the .osm.pbf file, for source file").optional(),
          planned: z.boolean().optional().describe("keep roads tagged as planned or under construction"),
        },
        annotations: write,
      },
      run(
        "project:write",
        async (a: {
          project_id: string;
          source: "overpass" | "geofabrik" | "file";
          file?: z.infer<ReturnType<typeof agentFile>>;
          planned?: boolean;
        }) => {
          const planned = a.planned ?? false;
          if (a.source !== "file") {
            if (a.file) throw new ImportToolError("a file is only read with source file");
            return {
              import: await geodata.startOsm(as("import_osm"), a.project_id, { method: a.source, planned }),
            };
          }
          if (!a.file) throw new ImportToolError("source file needs the .osm.pbf file");
          await mayImport(a.project_id);
          const f = await streamAgentFile(a.file, "upload.osm.pbf", files);
          return {
            import: await consume(f.body, () =>
              geodata.uploadPbf(as("import_osm"), a.project_id, f.body, { fileName: f.name, planned }),
            ),
          };
        },
      ),
    );

    server.registerTool(
      "import_elevation",
      {
        title: "Import elevation",
        description:
          "Import ground heights for the project area, as the Map data panel does: Copernicus GLO-30, or the " +
          "planner's own GeoTIFF terrain model (such as LiDAR; in the call or a public link), which wins over " +
          "GLO-30 where it has heights and replaces the earlier own grid. Runs in the background; follow it with " +
          "get_map_data_status. Owners and Editors.",
        inputSchema: {
          project_id: projectId,
          source: z.enum(["copernicus", "file"]),
          file: agentFile("the GeoTIFF, for source file").optional(),
          crs: z
            .string()
            .trim()
            .max(10_000)
            .optional()
            .describe("the file's coordinate system (EPSG:n, PROJ or WKT) when the file does not name it"),
          source_name: z
            .string()
            .trim()
            .max(200)
            .optional()
            .describe("who made the grid, for its Source record"),
          licence: z.string().trim().max(200).optional(),
          accuracy_m: z.number().min(0).max(100).optional().describe("vertical accuracy, metres"),
        },
        annotations: write,
      },
      run(
        "project:write",
        async (a: {
          project_id: string;
          source: "copernicus" | "file";
          file?: z.infer<ReturnType<typeof agentFile>>;
          crs?: string;
          source_name?: string;
          licence?: string;
          accuracy_m?: number;
        }) => {
          if (a.source === "copernicus") {
            if (a.file) throw new ImportToolError("a file is only read with source file");
            return { import: await geodata.startDem(as("import_elevation"), a.project_id) };
          }
          if (!a.file) throw new ImportToolError("source file needs the GeoTIFF");
          await mayImport(a.project_id);
          const f = await streamAgentFile(a.file, "elevation.tif", files);
          return {
            import: await consume(f.body, () =>
              geodata.uploadDem(as("import_elevation"), a.project_id, f.body, {
                fileName: f.name,
                crs: a.crs ?? null,
                sourceName: a.source_name ?? null,
                licence: a.licence ?? null,
                accuracyM: a.accuracy_m ?? null,
              }),
            ),
          };
        },
      ),
    );

    server.registerTool(
      "cancel_map_data_import",
      {
        title: "Cancel map data import",
        description: "Cancel a queued or running OpenStreetMap or elevation import. Owners and Editors.",
        inputSchema: { project_id: projectId, import_id: importId },
        annotations: { ...write, openWorldHint: false },
      },
      run("project:write", async (a: { project_id: string; import_id: string }) => ({
        import: await geodata.cancel(as("cancel_map_data_import"), a.project_id, a.import_id),
      })),
    );

    server.registerTool(
      "remove_map_data_import",
      {
        title: "Remove map data import",
        description:
          "Remove a finished OpenStreetMap or elevation import and the data it brought (such as the planner's own " +
          "elevation grid), as the Map data panel's Remove does. Owners and Editors.",
        inputSchema: { project_id: projectId, import_id: importId },
        annotations: remove,
      },
      run("project:write", async (a: { project_id: string; import_id: string }) => {
        await geodata.remove(as("remove_map_data_import"), a.project_id, a.import_id);
        return { removed: a.import_id };
      }),
    );
  }

  if (d.layers) {
    const layers = d.layers;
    server.registerTool(
      "list_population_layers",
      {
        title: "Population layers",
        description:
          "The population layers of a project, as the GIS tab's Population panel lists them: WorldPop and GHSL " +
          "imports and the planners' own files, with their status, total, source, licence and confidence, which " +
          "one is primary (the one the analyses use), and the choices and limits of imports.",
        inputSchema: { project_id: projectId },
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      run("project:read", ({ project_id }: { project_id: string }) => layers.overview(actor, project_id)),
    );

    server.registerTool(
      "import_population",
      {
        title: "Import population",
        description:
          "Import WorldPop or GHSL population for the project area as a new layer, as the Population panel does. " +
          "Runs in the background; follow it with list_population_layers. Owners and Editors. A connection that " +
          "proposes its changes proposes the import instead: it starts when the person accepts the proposal.",
        inputSchema: { project_id: projectId, request: importRequest },
        annotations: write,
      },
      run("project:write", async (a: { project_id: string; request: z.infer<typeof importRequest> }) => {
        if (agentAccess(a.project_id) === "propose") {
          const p = await layers.proposeImport(as("import_population"), a.project_id, a.request);
          return {
            proposed: true,
            proposal_id: p.proposalId,
            note: "The import is proposed: it starts when the person who connected you accepts the proposal.",
          };
        }
        return { layer: await layers.startImport(as("import_population"), a.project_id, a.request) };
      }),
    );

    server.registerTool(
      "upload_population_file",
      {
        title: "Upload population file",
        description:
          "Add the planner's own population as a new layer, as the Population panel's upload does: a GeoTIFF of " +
          "people per cell or per km², GeoJSON zones with a people field, or a CSV of points or of zones joined to " +
          "a GeoJSON zone layer. details name the layer, its source, licence, confidence and reference year. " +
          "Owners and Editors.",
        inputSchema: {
          project_id: projectId,
          file: agentFile("the population file"),
          details: layerDetails,
          format: uploadMeta.describe("how to read the file"),
        },
        annotations: write,
      },
      run(
        "project:write",
        async (a: {
          project_id: string;
          file: z.infer<ReturnType<typeof agentFile>>;
          details: z.infer<typeof layerDetails>;
          format: z.infer<typeof uploadMeta>;
        }) => {
          await mayImport(a.project_id);
          const f = await readAgentFile(a.file, populationSettings().maxUploadBytes, "population", files);
          if (agentAccess(a.project_id) === "propose") {
            const p = await layers.proposeUpload(
              as("upload_population_file"),
              a.project_id,
              a.details,
              a.format,
              f.bytes,
              f.name,
            );
            return {
              proposed: true,
              proposal_id: p.proposalId,
              note: "The upload is proposed: the layer is added when the person who connected you accepts the proposal.",
            };
          }
          return {
            layer: await layers.upload(
              as("upload_population_file"),
              a.project_id,
              a.details,
              a.format,
              f.bytes,
            ),
          };
        },
      ),
    );

    server.registerTool(
      "change_population_layer",
      {
        title: "Change population layer",
        description:
          "Change a population layer's details (name, licence, source link, citation, confidence, reference year). " +
          "Owners and Editors.",
        inputSchema: { project_id: projectId, layer_id: layerId, details: detailsPatch },
        annotations: { ...write, openWorldHint: false },
      },
      run(
        "project:write",
        async (a: {
          project_id: string;
          layer_id: string;
          details: Partial<z.infer<typeof layerDetails>>;
        }) => {
          const patch = Object.fromEntries(Object.entries(a.details).filter(([, v]) => v !== undefined));
          if (!Object.keys(patch).length) throw new ImportToolError("nothing to change");
          return {
            layer: await layers.update(as("change_population_layer"), a.project_id, a.layer_id, patch),
          };
        },
      ),
    );

    server.registerTool(
      "set_primary_population_layer",
      {
        title: "Set primary population layer",
        description:
          "Choose the population layer the project's analyses use, or none (null: WorldPop's live grid). Owners " +
          "and Editors.",
        inputSchema: { project_id: projectId, layer_id: layerId.nullable() },
        annotations: { ...write, openWorldHint: false },
      },
      run("project:write", async (a: { project_id: string; layer_id: string | null }) => ({
        layers: await layers.setPrimary(as("set_primary_population_layer"), a.project_id, a.layer_id),
      })),
    );

    server.registerTool(
      "remove_population_layer",
      {
        title: "Remove population layer",
        description: "Delete a population layer of a project. Owners and Editors.",
        inputSchema: { project_id: projectId, layer_id: layerId },
        annotations: remove,
      },
      run("project:write", async (a: { project_id: string; layer_id: string }) => {
        await layers.remove(as("remove_population_layer"), a.project_id, a.layer_id);
        return { removed: a.layer_id };
      }),
    );
  }

  if (d.projectRuns) {
    const runs = d.projectRuns;
    type F = z.infer<ReturnType<typeof agentFile>>;
    const save = async (tool: string, project: string, ask: Record<string, unknown> & { kind: string }) => {
      const r = await runs.fileImport(as(tool), project, ask);
      return {
        saved: true,
        kind: r.target,
        version: r.version,
        updated_at: r.updatedAt,
        read: r.read,
        notes: r.notes,
        note: "Read as the page reads the file and saved. Everyone with the project open sees it; it is in the project's audit trail.",
      };
    };
    /** One tool per import: its file, its limit, and its own settings. */
    const fileTool = (
      name: string,
      title: string,
      description: string,
      what: string,
      max: number,
      fallback: string,
      kind: string,
      extra: Record<string, z.ZodType> = {},
    ) =>
      server.registerTool(
        name,
        {
          title,
          description: `${description} Owners and Editors; the file comes in the call or as a public https link.`,
          inputSchema: { project_id: projectId, file: agentFile(what), ...extra },
          annotations: write,
        },
        run("project:write", async (a: { project_id: string; file: F } & Record<string, unknown>) => {
          await mayImport(a.project_id);
          const f = await readAgentFile(a.file, max, fallback, files);
          const rest = Object.fromEntries(
            Object.entries(a).filter(([k]) => k !== "project_id" && k !== "file"),
          );
          return save(name, a.project_id, { kind, ...rest, file: { name: f.name, bytes: f.bytes } });
        }),
      );
    const MB = 1024 * 1024;

    fileTool(
      "import_gtfs_feed",
      "Import GTFS feed",
      "Import a GTFS feed (a zip) as the Journey planner's GTFS import does, with the GTFS plugin's importer: the " +
        "busiest Wednesday's service unless date is given, the whole feed unless bbox is given. It is added to " +
        "the project's feeds (at most 5; the oldest is left out), which the journey planner and accessibility use.",
      "the GTFS zip (base64 in the call, or a link to the feed)",
      100 * MB,
      "feed.zip",
      "gtfs",
      {
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("the service day to take, YYYY-MM-DD"),
        bbox: z
          .tuple([
            z.number().min(-180).max(180),
            z.number().min(-90).max(90),
            z.number().min(-180).max(180),
            z.number().min(-90).max(90),
          ])
          .optional()
          .describe("[west, south, east, north]: only stops inside"),
      },
    );
    fileTool(
      "import_rail_tracks",
      "Import rail tracks",
      "Add the lines of a GeoJSON, KML or KMZ file, or the alignments of a LandXML file (.xml) with their curves " +
        "and profiles, to the project's railway as tracks, as Project preferences → Import does. Every track takes " +
        "the settings given (default double track at street level). On a project without a railway, mode sets " +
        "the railway's mode. Check the result with check_railway.",
      "the GeoJSON, KML, KMZ or LandXML file",
      50 * MB,
      "tracks.geojson",
      "rail_tracks",
      {
        tracks: z.union([z.literal(1), z.literal(2)]).optional(),
        level: z
          .enum(["underground2", "underground", "cutting", "street", "elevated", "elevated2"])
          .optional(),
        power: z.enum(["auto", "overhead", "third_rail", "none"]).optional(),
        use: z.enum(["running", "storage"]).optional(),
        mode: z
          .enum([
            "tram",
            "light_rail",
            "metro",
            "commuter_rail",
            "regional_rail",
            "long_distance_rail",
            "high_speed_rail",
          ])
          .optional(),
      },
    );
    fileTool(
      "import_demand_zones",
      "Import demand zones",
      "Replace the project's demand zones with the planner's own, from GeoJSON polygons, as GIS → Demand zones " +
        "does: population, jobs, students and the other values are read from properties of the same name or a " +
        "common alias (pop, jobs…).",
      "the GeoJSON FeatureCollection of zones (WGS 84)",
      20 * MB,
      "zones.geojson",
      "demand_zones",
    );
    fileTool(
      "import_destinations",
      "Import destinations",
      "Set the destinations the accessibility analysis counts from GeoJSON, as the Accessibility panel's upload " +
        "does: points (or the middle of lines and areas), each in the category of its category, kind, type or " +
        "amenity property, counted by its count, jobs, capacity, weight or value (1 when none).",
      "the GeoJSON of destinations",
      20 * MB,
      "destinations.geojson",
      "destinations",
    );
    fileTool(
      "import_observed_counts",
      "Import observed counts",
      "Add observed weekday boardings of lines and stops for the demand model's calibration from CSV, as " +
        "Tables → Demand → Observed does; they are added to the counts already there.",
      "the CSV of observed counts",
      20 * MB,
      "observed.csv",
      "observed_counts",
    );
    fileTool(
      "import_traffic_counts",
      "Import traffic counts",
      "Add traffic counts per street or junction from CSV, as GIS → Traffic counts does (name, kind, lon, lat, " +
        "direction, from, to, cars); road runs with a car matrix fit it to them.",
      "the CSV of traffic counts",
      20 * MB,
      "counts.csv",
      "traffic_counts",
    );
    fileTool(
      "import_car_matrix",
      "Import car matrix",
      "Set the car origin–destination matrix road runs take their background traffic from, from CSV, as GIS → " +
        "Traffic counts does. It replaces the matrix there.",
      "the CSV of the car matrix",
      50 * MB,
      "matrix.csv",
      "car_matrix",
    );

    server.registerTool(
      "import_vehicles",
      {
        title: "Import vehicles",
        description:
          "Add own vehicles to the project from JSON vehicle files, as Project preferences → Vehicles does: each " +
          "file holds a vehicle or a list, checked for its core fields; rejected ones are listed with why. Owners " +
          "and Editors; files come in the call or as public https links.",
        inputSchema: {
          project_id: projectId,
          files: z.array(agentFile("a vehicle JSON file")).min(1).max(20),
        },
        annotations: write,
      },
      run("project:write", async (a: { project_id: string; files: F[] }) => {
        await mayImport(a.project_id);
        const read = [];
        for (const f of a.files) {
          const r = await readAgentFile(f, 2 * 1024 * 1024, "vehicle.json", files);
          read.push({ name: r.name, bytes: r.bytes });
        }
        return save("import_vehicles", a.project_id, { kind: "vehicles", files: read });
      }),
    );
  }

  if (d.regions) {
    const { benefits, projects, kept } = d.regions;
    const lonlat = z
      .tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])
      .describe("[longitude, latitude] of a point inside the area");
    /** The OpenStreetMap areas at a point, kept with the project's facts as the page's look-up keeps them. */
    const areasAt = async (project: string, at: [number, number], wide: boolean) => {
      await projects.access(actor, project, "read");
      const live = () => benefits.areasAt(at[0], at[1], wide);
      if (!kept) return live();
      const r = await kept.through(project, "facts", factKey.osmAreas(at[0], at[1], wide), async () =>
        JSON.stringify(await live()),
      );
      return JSON.parse(r.body) as Awaited<ReturnType<typeof live>>;
    };

    server.registerTool(
      "find_osm_areas",
      {
        title: "Find OpenStreetMap areas",
        description:
          "The OpenStreetMap areas (administrative boundaries, neighbourhoods, named places) containing a point, " +
          "smallest first, as GIS → Regions' import lists them: id, name, kind, admin level and size. Pick one for " +
          "add_osm_region. wide adds states and provinces.",
        inputSchema: { project_id: projectId, lonlat, wide: z.boolean().optional() },
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      run("project:read", async (a: { project_id: string; lonlat: [number, number]; wide?: boolean }) => ({
        areas: (await areasAt(a.project_id, a.lonlat, a.wide ?? false)).map((x) => ({
          id: x.id,
          name: x.name,
          kind: x.kind,
          admin_level: x.adminLevel,
          area_km2: x.areaKm2,
          outline_points: x.ring.length,
        })),
        source: "© OpenStreetMap contributors (ODbL)",
      })),
    );

    server.registerTool(
      "add_osm_region",
      {
        title: "Add region from OpenStreetMap",
        description:
          "Add an OpenStreetMap area as a region of the project, as GIS → Regions' import does: its outline and " +
          "name, with the values given (each one left out keeps the sourced data in the benefit tables). An area " +
          "already imported is not added again. Change a region's values later with change_region. " +
          "Owners and Editors.",
        inputSchema: {
          project_id: projectId,
          lonlat: lonlat.describe("the point given to find_osm_areas"),
          osm_id: z.string().min(2).max(40).describe("the area's id from find_osm_areas, such as r123"),
          wide: z.boolean().optional().describe("as given to find_osm_areas"),
          name: z.string().trim().min(1).max(200).optional().describe("default the area's name"),
          values: z
            .strictObject({
              landUse: z.enum(["residential", "commercial", "industrial", "mixed", "public"]).optional(),
              landValuePerM2: z.number().min(0).optional().describe("per m² of floor area, project currency"),
              taxRevenuePerYear: z.number().min(0).optional().describe("project currency a year"),
              populationDensity: z.number().min(0).optional().describe("people per km²"),
              jobs: z.number().min(0).optional().describe("jobs in the whole region"),
              gdpPerCapita: z.number().min(0).optional().describe("project currency a year"),
              employmentRate: z
                .number()
                .min(0)
                .max(1)
                .optional()
                .describe("share of all residents with a job"),
            })
            .optional(),
          note: regionNote.optional(),
        },
        annotations: write,
      },
      run(
        "project:write",
        async (a: {
          project_id: string;
          lonlat: [number, number];
          osm_id: string;
          wide?: boolean;
          name?: string;
          values?: Record<string, number | string>;
          note?: string;
        }) => {
          await projects.access(actor, a.project_id, "edit");
          const areas = await areasAt(a.project_id, a.lonlat, a.wide ?? false);
          const area = areas.find((x) => x.id === a.osm_id);
          if (!area)
            throw new ImportToolError(
              `no OpenStreetMap area ${a.osm_id} contains that point; the areas there are: ${areas.map((x) => `${x.id} ${x.name}`).join(", ") || "none"}`,
            );
          const all = await projects.drawings(actor, a.project_id, "regions");
          const cur = all.regions;
          const doc = (cur?.doc ?? { regions: [] }) as { regions: { id: string; osmId?: string }[] };
          const existing = doc.regions.find((r) => r.osmId === area.id);
          if (existing)
            return {
              added: false,
              region: { id: existing.id, osm_id: area.id },
              note: "This area is already a region of the project.",
            };
          if (doc.regions.length >= 500) throw new ImportToolError("a project has at most 500 regions");
          const region = {
            id: `rg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            name: a.name ?? area.name,
            ring: area.ring,
            source: "osm",
            osmId: area.id,
            values: Object.fromEntries(Object.entries(a.values ?? {}).filter(([, v]) => v !== undefined)),
            ...(a.note?.trim() ? { note: a.note.trim() } : {}),
          };
          const saved = await projects.saveDrawing(
            as("add_osm_region"),
            a.project_id,
            "regions",
            { ...doc, regions: [...doc.regions, region] },
            cur?.version ?? null,
          );
          return {
            added: true,
            region: {
              id: region.id,
              name: region.name,
              osm_id: area.id,
              area_km2: area.areaKm2,
              values: region.values,
              note: region.note ?? null,
            },
            kind: "regions",
            version: saved.version,
          };
        },
      ),
    );
  }
}
