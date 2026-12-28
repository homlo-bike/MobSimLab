/**
 * The project runs service's exports (apps/api/src/simulation/project-runs.ts is the service): the GIS,
 * alignment, timetable and GTFS, demand zone and road Parquet downloads, the schematic map and the map view.
 */
import { gunzipSync } from "node:zlib";
import { BadRequestException, ServiceUnavailableException } from "@nestjs/common";
import { type ProjectActor, ProjectsService } from "../../projects/projects.service";
import { PluginsService } from "../../plugins/plugins.service";
import { CallerGoneError } from "../../agents/agent-call";
import { RunsService } from "../runs.service";
import { type DataCall, buildInThread } from "./thread";
import { svgToPng } from "./png";
import { MAX_ARCHIVE_TEXT } from "./tables";

/** Drawing kinds the network's GIS export and the railway's alignments read. */
// `scenarios`: the timetable is the base scenario's latest Run (features/timetables/scenarioTimetables.ts).
const EXPORT_DOCS = [
  "railway",
  "street-lines",
  "rail-timetable",
  "scenarios",
  "depots",
  "preferences",
  "fleet",
] as const;

/** Drawing kinds the timetable downloads read. */
const TIMETABLE_DOCS = [...EXPORT_DOCS, "plugin-lines"] as const;

/** Drawing kinds the demand zones read. */
const ZONE_DOCS = [
  "street-lines",
  "rail-timetable",
  "scenarios",
  "plugin-lines",
  "preferences",
  "fleet",
  "demand",
] as const;

const MAP_DOCS = ["railway", "street-lines", "plugin-lines", "preferences", "fleet", "schematic"] as const;

/** A file the page would download, made on the server (apps/web/src/server/projectRuns.ts `ExportedFile`). */
export interface ExportedFile {
  name: string;
  type: string;
  data: string | Uint8Array;
  note: string | null;
}

/** What an agent's picture of the map draws (apps/web/src/server/mapView.ts `MapViewAsk`). */
export interface MapViewAsk {
  bbox: [number, number, number, number];
  width: number;
  height: number;
  streets: boolean;
  aerial: boolean;
  scenario?: {
    stops: { id: string; name: string; lon: number; lat: number }[];
    lines: { id: string; name: string; colour: string | null; coords: [number, number][][] }[];
  } | null;
  marks?: { at: [number, number]; label?: string }[];
  labels: boolean;
}

/** The picture the bundle draws (apps/web/src/server/mapView.ts `MapView`). */
export interface MapView {
  svg: string;
  notes: string[];
  counts: Record<string, number>;
}

/** The exports and map drawings of ProjectRunsService, which delegates to it. */
export class ProjectRunsExports {
  constructor(
    private readonly projects: ProjectsService,
    private readonly runs: RunsService,
    private readonly plugins: PluginsService,
    private readonly data: (projectId: string) => DataCall,
  ) {}

  /** Purpose: an export of the bundle with the project's documents, plugins and name, made in a thread. */
  private async exportOf(
    actor: ProjectActor,
    projectId: string,
    fn: string,
    args: unknown[],
    what: string,
    kinds: readonly string[] = EXPORT_DOCS,
    named = true,
  ): Promise<ExportedFile | null> {
    const project = await this.projects.get(actor, projectId);
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(kinds.map((k) => [k, all[k as keyof typeof all]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    try {
      const f = await buildInThread<ExportedFile | null>(
        fn,
        [docs, plugins, ...(named ? [project.name] : []), ...args],
        this.data(projectId),
      );
      // Bytes come back from the thread as a Uint8Array of its own.
      return f && typeof f.data !== "string" ? { ...f, data: new Uint8Array(f.data) } : f;
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `${what} could not be made: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: the GIS tab's export of the project's network (street lines and stops, railway lines, stations and
   * tracks, road depots) as the page makes it, as GeoPackage, Shapefile (zip), GeoJSON (zip) or KML.
   * Inputs: the caller (must be able to read the project), the project and the format.
   * Output: the file, or null when there is nothing to export.
   * Throws: the projects service's refusal; 400 when the export failed; 503 when the bundle is missing.
   */
  gisExport(
    actor: ProjectActor,
    projectId: string,
    format: "gpkg" | "shp" | "geojson" | "kml",
  ): Promise<ExportedFile | null> {
    return this.exportOf(actor, projectId, "gisExport", [format], "the network's GIS export");
  }

  /**
   * Purpose: the railway's alignments as Project preferences' Export section makes them: every track and station
   * track as LandXML 1.2 or IFC 4.3, with its vertical profile from the ground heights.
   * Inputs: the caller (must be able to read the project), the project and the format.
   * Output: the file, or null without tracks or stations.
   * Throws: the projects service's refusal; 400 when the export failed; 503 when the bundle is missing.
   */
  alignmentExport(
    actor: ProjectActor,
    projectId: string,
    format: "landxml" | "ifc",
  ): Promise<ExportedFile | null> {
    return this.exportOf(actor, projectId, "alignmentExport", [format], "the railway's alignments");
  }

  /**
   * Purpose: the Tables tab's timetable downloads as the page makes them: every stop time as CSV, or the project's
   * GTFS feed of all day types for a year from today with the calendar's holidays and weekend.
   * Inputs: the caller (must be able to read the project), the project, the format and the feed's agency and time
   * zone. Output: the file, or null when no line runs.
   * Throws: the projects service's refusal; 400 when the export failed; 503 when the bundle is missing.
   */
  async timetableExport(
    actor: ProjectActor,
    projectId: string,
    format: "csv" | "gtfs",
    feed: { agencyUrl: string; timezone: string },
  ): Promise<ExportedFile | null> {
    return this.exportOf(
      actor,
      projectId,
      "timetableExport",
      [format, feed],
      "the timetables",
      TIMETABLE_DOCS,
    );
  }

  /**
   * Purpose: the Demand section's zones as the page downloads them (GeoJSON).
   * Inputs: the caller (must be able to read the project) and the project. Output: the file, or null without zones.
   * Throws: the projects service's refusal; 400 when the export failed; 503 when the bundle is missing.
   */
  async demandZonesExport(actor: ProjectActor, projectId: string): Promise<ExportedFile | null> {
    return this.exportOf(actor, projectId, "demandZonesExport", [], "the demand zones", ZONE_DOCS, false);
  }

  /**
   * Purpose: a finished road run's results as the Simulator tab downloads them: a zip of Parquet tables, with the
   * vehicles' trajectories and stop times from the replay when the run has one.
   * Inputs: the caller (must be able to read the project), the project and the run.
   * Throws: the runs service's refusal or 404; 400 when the run is not a finished road run or the file failed;
   * 503 when the bundle is missing.
   */
  async roadParquet(actor: ProjectActor, projectId: string, runId: string): Promise<ExportedFile> {
    const run = await this.runs.get(actor, projectId, runId);
    if (run.kind !== "road") throw new BadRequestException("no such road run");
    if (run.status !== "done" || !run.result)
      throw new BadRequestException(
        `the road run is ${run.status}: only a finished run has tables to download`,
      );
    // No replay, or one too large: the tables without the vehicles, as on the page.
    const replay = await this.runs
      .replay(actor, projectId, runId)
      .then((b) => gunzipSync(b, { maxOutputLength: MAX_ARCHIVE_TEXT }).toString("utf8"))
      .catch(() => null);
    const params = run.params as { from_s: number; to_s: number };
    try {
      const f = await buildInThread<ExportedFile>(
        "roadParquet",
        [run.result, replay, { from_s: params.from_s, to_s: params.to_s }],
        this.data(projectId),
      );
      return { ...f, data: typeof f.data === "string" ? f.data : new Uint8Array(f.data) };
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the road run's Parquet tables could not be made: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: the Schematic tab's network map or a line's strip map as Project preferences' Export section draws
   * it, as SVG or PNG (the SVG drawn on white at twice its size, or more so names are 10 px; less for a very large
   * map).
   * Inputs: the caller (must be able to read the project), the project and what to draw.
   * Output: the file, or null when the project has no lines (or not the one asked for).
   * Throws: the projects service's refusal; 400 when the map failed; 503 when the bundle is missing.
   */
  async schematicMap(
    actor: ProjectActor,
    projectId: string,
    ask: { line: string | null; format: "svg" | "png" },
  ): Promise<ExportedFile | null> {
    const drawn = (await this.exportOf(actor, projectId, "schematicMap", [ask], "the map", MAP_DOCS)) as
      (ExportedFile & { png?: { scale: number; namePx: number } }) | null;
    if (!drawn?.png) return drawn;
    const { png, ...file } = drawn;
    try {
      const data = await svgToPng(file.data as string, png.scale);
      const px = Math.round(png.namePx * png.scale * 10) / 10;
      const small =
        px < 10 ? `the station names are ${px} px in the image: use the SVG for a sharper map` : null;
      return { ...file, data, note: [file.note, small].filter(Boolean).join("; ") || null };
    } catch (e) {
      throw new BadRequestException(
        `the map could not be drawn as a PNG: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /**
   * Purpose: a picture of a part of the map for an agent, drawn in the bundle (`apps/web/src/server/mapView.ts`):
   * the project's network, the streets, an agent scenario and marked points, as SVG. Every member.
   * Output: the SVG, notes and counts. Throws: the projects service's refusal; 400 when it could not be drawn.
   */
  async mapView(actor: ProjectActor, projectId: string, ask: MapViewAsk): Promise<MapView> {
    const all = await this.projects.drawings(actor, projectId);
    const docs = Object.fromEntries(EXPORT_DOCS.map((k) => [k, all[k]?.doc ?? null]));
    const plugins = await this.plugins.forProject(actor, projectId);
    try {
      return await buildInThread<MapView>("mapView", [docs, plugins, ask], this.data(projectId));
    } catch (e) {
      if (e instanceof ServiceUnavailableException || e instanceof CallerGoneError) throw e;
      throw new BadRequestException(
        `the map could not be drawn: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
}
