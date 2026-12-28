import { grantMadeProject } from "../agents/agent-call";
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  Optional,
} from "@nestjs/common";
import { DATABASE, type Database } from "../db/database";
import { GeodataService } from "../geodata/geodata.service";
import { DRAWING_KINDS } from "../projects/drawings";
import { type ProjectActor, ProjectsService, type ProjectSummary } from "../projects/projects.service";
import { ToolFailedError, ToolInputError, ToolRunner } from "../tool-runner/runner";
import { withRunFiles } from "./attribution";
import { exportProject, mslabFileName, type SavedMslab } from "./export";
import { checkImport } from "./import-checks";
import { readLimits } from "./read-checks";
import { MslabMapService } from "./map-data";
import { ALL_FETCHED, type FetchedChoice, type FetchedCounts, MslabFetchedService } from "./fetched";
import { grantTokenProject } from "../iam/api-tokens";
import { takeTiles } from "../simulation/street-tiles";

/** Kept importable from here, where they were before they moved. */
export { mslabFileName, type SavedMslab, withRunFiles };

/**
 * Purpose: a project name not in `taken`: the name itself, else the name with the first free number from 2,
 * "Name (2)", "Name (3)"…, cut to the 200 characters a name may have.
 */
export function freeName(name: string, taken: string[]): string {
  const used = new Set(taken.map((n) => n.trim()));
  if (!used.has(name.trim())) return name;
  for (let k = 2; ; k++) {
    const suffix = ` (${k})`;
    const n = `${name.slice(0, 200 - suffix.length)}${suffix}`;
    if (!used.has(n)) return n;
  }
}

/** What an import created and what it left out. */
export interface ImportOutcome {
  project: ProjectSummary;
  /** What the file holds that this MobSimLab could not take, each with the reason. */
  skipped: string[];
  /** The file's format version when it was upgraded on the way in. */
  migratedFrom: string | null;
  /** Kinds of data from the file that a job is still bringing in ("osm": the map extract's import is queued). */
  queued: string[];
}

/**
 * Save a project as a `.mslab` file and open one as a new project (ADR-0021). Export reads the project from the
 * database in the API; import reads the uploaded file only in the sandboxed tool-runner (`mslab-read`) and
 * saves what it returns after checking it once more.
 */
@Injectable()
export class MslabService {
  private readonly logger = new Logger(MslabService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly projects: ProjectsService,
    private readonly tools: ToolRunner,
    private readonly map: MslabMapService,
    private readonly fetched: MslabFetchedService,
    // Absent when the API is assembled without imports (some tests): a file's map extract is then skipped.
    @Optional() private readonly geodata?: GeodataService,
  ) {}

  /**
   * Purpose: refuse a caller who may not save the project as a file: 404 when they may not open it, 403 when they
   * see it only because it is public. Checked again when a file made earlier is downloaded.
   */
  async assertMaySave(actor: ProjectActor, id: string): Promise<void> {
    if ((await this.projects.get(actor, id)).viaPublic)
      throw new ForbiddenException("public projects are read-only; ask the owner for access");
  }

  /**
   * Purpose: the project as a `.mslab` file. Members may save a copy; people who see the project only because it
   * is public may not (403), as they may not duplicate it.
   * Inputs: `includeRuns` adds the finished simulation runs, `includeMap` the viewer's map data and
   * `includeResults` the results the tools worked out; `includeVehicles` false leaves out the own vehicles and fleet;
   * `includeComments` and `includeHistory` add the comments and the history of changed values (format 1.5);
   * `fetched` names the kinds of fetched and imported data to add (format 1.6): location facts, live tiles,
   * elevation and population layers. `signal` stops the save between its steps and removes what was written
   * (the caller hung up: a proxy that gave up kept a full save running for each retry, 2026-12-23).
   * Output: the file name, its size and where it was written; call `done` once it was sent.
   * Side effects: writes the file to a temporary folder; audit `project.exported` (runs included, size).
   */
  async export(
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
    await this.assertMaySave(actor, id);
    return exportProject(
      { db: this.db, projects: this.projects, map: this.map, fetched: this.fetched },
      actor,
      id,
      includeRuns,
      includeMap,
      includeResults,
      includeVehicles,
      includeComments,
      includeHistory,
      fetched,
      signal,
    );
  }

  /**
   * Purpose: open a `.mslab` file as a new project owned by the caller. Never changes an existing project.
   * Inputs: the uploaded bytes. Output: the new project and what was left out.
   * The file is read and checked only in the sandboxed tool-runner; its drawings are checked again against the
   * editors' outlines here. Drawings of tools this MobSimLab lacks, plugins it does not have, and drawings saved
   * by a newer version of a tool are left out and listed in `skipped`.
   * Side effects: audit `project.created` and `project.imported` on the new project's chain.
   */
  async import(
    actor: ProjectActor,
    upload: Buffer | { file: string; bytes: number },
  ): Promise<ImportOutcome> {
    const bytes = { length: Buffer.isBuffer(upload) ? upload.length : upload.bytes };
    let newId: string;
    let skipped: string[];
    let migratedFrom: string | null;
    let queued: string[];
    try {
      ({ newId, skipped, migratedFrom, queued } = await this.tools.run(
        "mslab-read",
        upload,
        async (raw, scratch) => {
          const {
            res,
            skipped,
            drawings,
            runs,
            results,
            comments,
            historyEntries,
            fetchedData,
            plugins,
            modes,
            area,
          } = await checkImport(this.db, raw, scratch);
          const newId = await this.db.transaction().execute(async (tx) => {
            const now = new Date();
            // A name the importer already uses gets a number: "Damascus (2)", "Damascus (3)"…
            const taken = await tx
              .selectFrom("project.project as p")
              .innerJoin("project.member as m", "m.project_id", "p.id")
              .select("p.name")
              .where("m.user_id", "=", actor.userId)
              .where("p.deleted_at", "is", null)
              .execute();
            const name = freeName(
              res.project.name,
              taken.map((r) => r.name),
            );
            const p = await tx
              .insertInto("project.project")
              .values({
                name,
                description: res.project.description,
                area_name: res.project.areaName,
                area_polygons: JSON.stringify(area),
                modes,
                copied_from: null,
                updated_at: now,
                archived_at: null,
                deleted_at: null,
              })
              .returning("id")
              .executeTakeFirstOrThrow();
            await tx
              .insertInto("project.member")
              .values({ project_id: p.id, user_id: actor.userId, role: "owner", added_by: actor.userId })
              .execute();
            await grantMadeProject(tx, p.id);
            await grantTokenProject(tx, p.id);
            for (const d of drawings)
              await tx
                .insertInto("project.drawing")
                .values({
                  project_id: p.id,
                  kind: d.kind,
                  schema_version: DRAWING_KINDS[d.kind].schemaVersion,
                  doc: d.doc,
                  updated_by: actor.userId,
                  updated_at: now,
                })
                .execute();
            for (const pl of plugins)
              await tx
                .insertInto("project.plugin")
                .values({
                  project_id: p.id,
                  plugin_id: pl.id,
                  enabled: pl.enabled,
                  version: pl.version,
                  updated_by: actor.userId,
                  updated_at: now,
                })
                .execute();
            for (const r of results)
              await tx
                .insertInto("project.result")
                .values({
                  project_id: p.id,
                  kind: r.kind,
                  inputs: r.inputs,
                  body: r.body,
                  computed_by: actor.userId,
                  computed_at: r.computedAt,
                })
                .execute();
            // The runs' new ids by their ids in the file, for the comments on them.
            const newRunIds = new Map<string, string>();
            for (const r of runs) {
              // New ids: the same file may be opened more than once on one instance.
              // The run's street tiles are kept once per distinct set, as a run of this instance keeps them.
              const net = await takeTiles(tx, r.network);
              const run = await tx
                .insertInto("simulation.run")
                .values({
                  project_id: p.id,
                  kind: r.m.kind,
                  status: r.m.status,
                  input: r.input,
                  network: net.network,
                  tiles_id: net.tilesId,
                  lines: r.lines,
                  progress: r.progress,
                  result: r.result,
                  error: r.m.error,
                  created_by: actor.userId,
                  created_at: new Date(r.m.createdAt),
                  started_at: r.m.startedAt ? new Date(r.m.startedAt) : null,
                  finished_at: r.m.finishedAt ? new Date(r.m.finishedAt) : null,
                })
                .returning("id")
                .executeTakeFirstOrThrow();
              newRunIds.set(r.m.id, run.id);
              if (r.replay)
                await tx
                  .insertInto("simulation.run_replay")
                  .values({ run_id: run.id, data: r.replay })
                  .execute();
              for (const part of r.parts)
                await tx
                  .insertInto("simulation.run_replay_part")
                  .values({ run_id: run.id, part: part.name, data: part.data })
                  .execute();
              for (const f of r.files)
                await tx
                  .insertInto("simulation.run_file")
                  .values({ run_id: run.id, name: f.name, media_type: f.mediaType, content: f.content })
                  .execute();
            }
            // New ids for the comments, the replies pointing at their thread's new first comment.
            const newIds = new Map<string, string>();
            for (const c of comments) {
              const row = await tx
                .insertInto("collab.comment")
                .values({
                  project_id: p.id,
                  object_type: c.objectType,
                  object_id:
                    c.objectType === "simulation-run"
                      ? (newRunIds.get(c.objectId) ?? c.objectId)
                      : c.objectId,
                  parent_id: c.parentId ? newIds.get(c.parentId)! : null,
                  body: c.body,
                  author_id: null,
                  created_at: new Date(c.createdAt),
                  edited_at: c.editedAt ? new Date(c.editedAt) : null,
                  resolved_at: c.parentId === null && c.resolvedAt ? new Date(c.resolvedAt) : null,
                  resolved_by: null,
                  from_file: true,
                  file_author: c.author,
                  file_resolved_by: c.parentId === null && c.resolvedAt ? c.resolvedBy : null,
                  // Older files only knew resolved threads; a status other than open needs its time.
                  status:
                    c.parentId === null && c.resolvedAt
                      ? c.status && c.status !== "open"
                        ? c.status
                        : "resolved"
                      : "open",
                  agent_name: c.agent?.trim() ? c.agent.trim().slice(0, 200) : null,
                  ...(c.parentId === null && c.at
                    ? { lng: c.at[0], lat: c.at[1], object_label: c.label?.trim() || null }
                    : {}),
                })
                .returning("id")
                .executeTakeFirstOrThrow();
              newIds.set(c.id, row.id);
            }
            for (const [n, e] of historyEntries.entries())
              await tx
                .insertInto("project.file_value_history")
                .values({
                  project_id: p.id,
                  n,
                  at: new Date(e.at),
                  by_name: e.by,
                  action: e.kind,
                  value_id: e.id,
                  before: JSON.stringify(e.before),
                  after: JSON.stringify(e.after),
                  reason: e.reason,
                })
                .execute();
            const stored: FetchedCounts = fetchedData
              ? await this.fetched.restore(tx, p.id, actor.userId, fetchedData)
              : { facts: 0, live: 0, elevationTiles: 0, populationLayers: 0 };
            await this.projects.logProject(
              actor,
              p.id,
              "project.created",
              null,
              { name, imported: true },
              tx,
            );
            await this.projects.logProject(
              actor,
              p.id,
              "project.imported",
              null,
              {
                formatVersion: res.migratedFrom ?? res.formatVersion,
                appVersion: res.appVersion,
                sourceProjectId: res.project.id,
                drawings: drawings.map((d) => d.kind),
                plugins: plugins.length,
                runs: runs.length,
                results: results.length,
                comments: comments.length,
                history: historyEntries.length,
                fetched: stored,
                skipped: skipped.length,
                bytes: bytes.length,
              },
              tx,
            );
            return p.id;
          });
          // The map extract is imported by a job, as an uploaded extract is; the project opens meanwhile.
          const jobs: string[] = [];
          if (fetchedData?.osm) {
            let queued = false;
            try {
              queued = !!(await this.geodata?.restoreOsm(
                actor,
                newId,
                fetchedData.osm.body,
                fetchedData.osm.index,
              ));
            } catch (e) {
              this.logger.warn(`mslab import: the map extract was not queued: ${(e as Error).message}`);
            }
            if (!queued) skipped.push("the map extract: it could not be imported here");
            else jobs.push("osm");
          }
          return { newId, skipped, migratedFrom: res.migratedFrom, queued: jobs };
        },
        readLimits(),
      ));
    } catch (e) {
      if (e instanceof ToolInputError)
        throw new BadRequestException(`This file cannot be opened: ${e.message}`);
      if (e instanceof ToolFailedError) {
        this.logger.warn(`mslab import failed: ${e.message}`);
        throw new BadRequestException("This file cannot be opened: it could not be read safely");
      }
      throw e;
    }
    return { project: await this.projects.get(actor, newId), skipped, migratedFrom, queued };
  }
}
