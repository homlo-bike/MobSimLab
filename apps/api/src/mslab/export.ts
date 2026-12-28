import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "../db/database";
import { areaPolygonsOf } from "../projects/project-area";
import type { ProjectActor, ProjectsService } from "../projects/projects.service";
import { ZipFileWriter } from "../tool-runner/zip.mts";
import { attribution } from "./attribution";
import { writeComments, writeHistory, writeResults, writeRuns } from "./export-parts";
import { ALL_FETCHED, type FetchedChoice, type MslabFetchedService } from "./fetched";
import {
  FILES,
  FORMAT_NAME,
  FORMAT_VERSION,
  FORMAT_VERSION_COMMENTS,
  FORMAT_VERSION_FETCHED,
  FORMAT_VERSION_MAP,
  FORMAT_VERSION_PINS,
  FORMAT_VERSION_POLYGONS,
  FORMAT_VERSION_RESULTS,
  FORMAT_VERSION_WITHOUT_MAP,
  type Manifest,
  MAX_MSLAB_BYTES,
  MSLAB_ZIP_LIMITS,
  type PluginsFile,
  type ProjectFile,
} from "./format.mts";
import type { MapDataSummary, MslabMapService } from "./map-data";

/** Saving a project as a `.mslab` file (ADR-0021): read from the database, written to disk entry by entry. */

/** The API's version, written into each file's manifest. */
const APP_VERSION = (() => {
  try {
    return (
      JSON.parse(readFileSync(join(__dirname, "..", "..", "package.json"), "utf8")) as { version: string }
    ).version;
  } catch {
    return "0.0.0";
  }
})();

/** Room left in a file for its manifest and attribution when fetched data fills it. */
const FETCHED_MARGIN_BYTES = 8 * 1024 * 1024;

/** Purpose: SHA-256 of bytes, lower-case hex. */
function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}
/** Purpose: a file name for a project: its name with only safe characters. */
export function mslabFileName(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[^\w\s.-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 80);
  return `${base || "project"}.mslab`;
}

/** A `.mslab` file written to disk for download. */
export interface SavedMslab {
  fileName: string;
  /** Size of the file. */
  bytes: number;
  /** Where it was written (a temporary folder of its own). */
  path: string;
  /** Removes the file and its folder; call once it was sent. */
  done: () => Promise<void>;
}

/** What saving a project needs from the API. */
export interface ExportDeps {
  db: Database;
  projects: ProjectsService;
  map: MslabMapService;
  fetched: MslabFetchedService;
}

/**
 * Purpose: the project as a `.mslab` file, for a caller `MslabService.export` has already let save it.
 * Inputs: `includeRuns` adds the finished simulation runs, `includeMap` the viewer's map data and
 * `includeResults` the results the tools worked out; `includeVehicles` false leaves out the own vehicles and fleet;
 * `includeComments` and `includeHistory` add the comments and the history of changed values (format 1.5);
 * `fetched` names the kinds of fetched and imported data to add (format 1.6): location facts, live tiles,
 * elevation and population layers. `signal` stops the save between its steps and removes what was written
 * (the caller hung up: a proxy that gave up kept a full save running for each retry, 2026-12-23).
 * Output: the file name, its size and where it was written; call `done` once it was sent.
 * Side effects: writes the file to a temporary folder; audit `project.exported` (runs included, size).
 */
export async function exportProject(
  deps: ExportDeps,
  actor: ProjectActor,
  id: string,
  includeRuns: boolean,
  includeMap = false,
  includeResults = true,
  includeVehicles = true,
  includeComments = true,
  includeHistory = true,
  fetched: FetchedChoice = ALL_FETCHED,
  signal?: AbortSignal,
): Promise<SavedMslab> {
  const p = await deps.db
    .selectFrom("project.project")
    .select([
      "id",
      "name",
      "description",
      "area_name",
      "modes",
      "created_at",
      "updated_at",
      "area_mode",
      "area_polygons",
      "auto_area_polygons",
    ])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  const drawings = (
    await deps.db
      .selectFrom("project.drawing")
      .select(["kind", "schema_version", "doc", "updated_at"])
      .where("project_id", "=", id)
      .orderBy("kind")
      .execute()
  ).filter((d) => includeVehicles || d.kind !== "fleet");
  // Other projects shown as layers go into the file only for someone who may open those projects.
  for (const d of drawings) d.doc = await deps.projects.otherProjectsAsSeenBy(actor, d.kind, d.doc, true);
  const plugins = await deps.db
    .selectFrom("project.plugin")
    .select(["plugin_id", "enabled", "version"])
    .where("project_id", "=", id)
    .orderBy("plugin_id")
    .execute();

  // The file is written to disk one entry at a time, so a project of a gigabyte is saved without holding it in
  // memory; the manifest goes last, with the checksum of every entry.
  const dir = await mkdtemp(join(tmpdir(), "msl-save-"));
  const path = join(dir, "project.mslab");
  const zip = new ZipFileWriter(path);
  const listed: Manifest["files"] = {};
  const put = (name: string, body: Buffer, packed?: ReturnType<ZipFileWriter["pack"]>) => {
    zip.add(name, packed ?? body);
    listed[name] = { sha256: sha256(body), bytes: body.length };
  };
  const add = (name: string, value: unknown) =>
    put(
      name,
      Buffer.isBuffer(value)
        ? value
        : Buffer.from(typeof value === "string" ? value : JSON.stringify(value, null, 1)),
    );
  try {
    const project: ProjectFile = {
      id: p.id,
      name: p.name,
      description: p.description,
      areaName: p.area_name,
      modes: p.modes,
      createdAt: p.created_at.toISOString(),
      updatedAt: p.updated_at.toISOString(),
    };
    // The area as the project holds it now: an automatic one is written as polygons, as a drawn one is.
    const polygons = areaPolygonsOf(p);
    if (polygons.length) project.areaPolygons = polygons;
    add(FILES.project, project);
    const pluginsFile: PluginsFile = {
      plugins: plugins.map((r) => ({ id: r.plugin_id, enabled: r.enabled, version: r.version })),
    };
    add(FILES.plugins, pluginsFile);
    for (const d of drawings)
      add(FILES.drawing(d.kind), {
        kind: d.kind,
        schemaVersion: d.schema_version,
        updatedAt: d.updated_at.toISOString(),
        doc: d.doc,
      });

    const resultCount = await writeResults(deps.db, id, includeResults, put);

    signal?.throwIfAborted();
    const { runCount, runFileCount, hasSimulation, exportedRuns } = await writeRuns(
      deps.db,
      id,
      includeRuns,
      add,
    );
    const { commentCount, commentExtras } = await writeComments(
      deps.db,
      id,
      includeComments,
      exportedRuns,
      add,
    );
    const historyCount = await writeHistory(deps.db, id, includeHistory, add);
    // Map data for the static viewer (format 1.4): the OpenStreetMap tiles, water, population and country
    // figures of the project area.
    let map: MapDataSummary | null = null;
    if (includeMap) {
      signal?.throwIfAborted();
      const m = await deps.map.files({
        projectId: id,
        docs: Object.fromEntries(drawings.map((d) => [d.kind, d.doc])),
        plugins: plugins.map((r) => ({ id: r.plugin_id, enabled: r.enabled })),
      });
      for (const [name, body] of m.files) add(name, body);
      map = m.summary;
    }
    // The data the project fetched or imported (format 1.6), as far as it fits in what a file may hold.
    // Each kind is weighed packed and unpacked before it goes in: the file may be up to MAX_MSLAB_BYTES and unpack
    // to up to the ZIP limit; a kind that no longer fits is left out and named.
    signal?.throwIfAborted();
    const got = await deps.fetched.files(
      id,
      polygons,
      fetched,
      (part) => {
        const packed = part.map(([name, body]) => [name, body, zip.pack(name, body)] as const);
        const unpacked = part.reduce((n, [, b]) => n + b.length, 0);
        const bytes = packed.reduce((n, [, , e]) => n + e.head.length + e.body.length + e.dir.length, 0);
        if (
          zip.unpacked + unpacked > MSLAB_ZIP_LIMITS.totalBytes - FETCHED_MARGIN_BYTES ||
          zip.bytes + bytes > MAX_MSLAB_BYTES - FETCHED_MARGIN_BYTES ||
          zip.count + part.length > MSLAB_ZIP_LIMITS.entries - 10
        )
          return false;
        for (const [name, body, e] of packed) put(name, body, e);
        return true;
      },
      signal,
    );
    signal?.throwIfAborted();
    // The oldest version that holds what the file carries, so that older readers still open it.
    const formatVersion = hasSimulation
      ? FORMAT_VERSION
      : commentExtras
        ? FORMAT_VERSION_PINS
        : got.count
          ? FORMAT_VERSION_FETCHED
          : commentCount || historyCount || runFileCount
            ? FORMAT_VERSION_COMMENTS
            : includeMap
              ? FORMAT_VERSION_MAP
              : polygons.length
                ? FORMAT_VERSION_POLYGONS
                : resultCount
                  ? FORMAT_VERSION_RESULTS
                  : FORMAT_VERSION_WITHOUT_MAP;
    add(
      FILES.attribution,
      attribution(
        project,
        drawings.map((d) => ({ kind: d.kind, doc: d.doc })),
        runCount,
        formatVersion,
        map,
        got.summary,
      ),
    );

    const manifest: Manifest = {
      format: FORMAT_NAME,
      formatVersion,
      app: { name: "MobSimLab", version: APP_VERSION },
      createdAt: new Date().toISOString(),
      project: { id: p.id, name: p.name },
      includes: includeMap ? { runs: includeRuns, map: true } : { runs: includeRuns },
      files: listed,
    };
    zip.add(FILES.manifest, JSON.stringify(manifest, null, 1));
    const bytes = zip.finish();
    await deps.projects.logProject(
      actor,
      id,
      "project.exported",
      null,
      {
        formatVersion,
        runs: runCount,
        results: resultCount,
        comments: commentCount,
        history: historyCount,
        map: map ? map.tiles : 0,
        facts: got.summary.facts,
        liveTiles: got.summary.liveTiles + got.summary.liveHeights,
        elevationTiles: got.summary.elevationTiles,
        populationLayers: got.summary.populationLayers.length,
        leftOut: got.summary.leftOut,
        bytes,
      },
      deps.db,
    );
    return {
      fileName: mslabFileName(p.name),
      bytes,
      path,
      done: () => rm(dir, { recursive: true, force: true }),
    };
  } catch (e) {
    zip.abort();
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
}
