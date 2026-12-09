import { z } from "zod";
import type { GeodataService } from "../geodata/geodata.service";
import type { ProjectActor } from "../projects/projects.service";
import { uploadMeta } from "../population/uploads";
import {
  importRequest,
  layerDetails,
  populationSettings,
  type PopulationLayersService,
} from "../population/layers.service";
import { AgentRefusal } from "./raw";
import { agentFile, type FileFetchOptions, readAgentFile, streamAgentFile } from "./agent-file";
import type { RunToolHost } from "./run.tools";

/**
 * Agent tools that import data into a project the way the GIS tab does (batch 6): OpenStreetMap and elevation
 * for the project area (Overpass, Geofabrik, Copernicus GLO-30, or the planner's own .osm.pbf or GeoTIFF), and
 * population layers (WorldPop, GHSL, or the planner's own GeoTIFF, GeoJSON or CSV). Files come in the call or as a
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
  /** Downloads of links (tests give their own fetch). */
  files?: FileFetchOptions;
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
          const f = await streamAgentFile(a.file, "upload.osm.pbf", files);
          return {
            import: await geodata.uploadPbf(as("import_osm"), a.project_id, f.body, {
              fileName: f.name,
              planned,
            }),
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
          const f = await streamAgentFile(a.file, "elevation.tif", files);
          return {
            import: await geodata.uploadDem(as("import_elevation"), a.project_id, f.body, {
              fileName: f.name,
              crs: a.crs ?? null,
              sourceName: a.source_name ?? null,
              licence: a.licence ?? null,
              accuracyM: a.accuracy_m ?? null,
            }),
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
          "Runs in the background; follow it with list_population_layers. Owners and Editors.",
        inputSchema: { project_id: projectId, request: importRequest },
        annotations: write,
      },
      run("project:write", async (a: { project_id: string; request: z.infer<typeof importRequest> }) => ({
        layer: await layers.startImport(as("import_population"), a.project_id, a.request),
      })),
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
          const f = await readAgentFile(a.file, populationSettings().maxUploadBytes, "population", files);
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
}
