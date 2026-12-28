import type { Logger } from "@nestjs/common";
import { grantMadeProject } from "../agents/agent-call";
import type { Database } from "../db/database";
import type { GeodataService } from "../geodata/geodata.service";
import { grantTokenProject } from "../iam/api-tokens";
import { DRAWING_KINDS } from "../projects/drawings";
import type { ProjectActor, ProjectsService } from "../projects/projects.service";
import { takeTiles } from "../simulation/street-tiles";
import type { FetchedCounts, FetchedData, MslabFetchedService } from "./fetched";
import type { checkImport } from "./import-checks";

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

/** What `checkImport` found an opened file to hold, checked and ready to be saved. */
export type CheckedImport = Awaited<ReturnType<typeof checkImport>>;

/** What saving an opened file needs from the API. */
export interface ImportDeps {
  db: Database;
  projects: ProjectsService;
  fetched: MslabFetchedService;
}

/**
 * Purpose: save a checked file as a new project owned by `actor`, in one transaction: the project (with a free
 * name), its owner, drawings, plugins, results, runs (new ids), comments (new ids, on the runs' new ids),
 * the history of changed values and the fetched data. Never changes an existing project.
 * Output: the new project's id. Side effects: audit `project.created` and `project.imported` on its chain.
 */
export async function saveImport(
  deps: ImportDeps,
  actor: ProjectActor,
  checked: CheckedImport,
  bytes: { length: number },
): Promise<string> {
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
  } = checked;
  const newId = await deps.db.transaction().execute(async (tx) => {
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
        await tx.insertInto("simulation.run_replay").values({ run_id: run.id, data: r.replay }).execute();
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
            c.objectType === "simulation-run" ? (newRunIds.get(c.objectId) ?? c.objectId) : c.objectId,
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
      ? await deps.fetched.restore(tx, p.id, actor.userId, fetchedData)
      : { facts: 0, live: 0, elevationTiles: 0, populationLayers: 0 };
    await deps.projects.logProject(actor, p.id, "project.created", null, { name, imported: true }, tx);
    await deps.projects.logProject(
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
  return newId;
}

/**
 * Purpose: queue the import of the file's OpenStreetMap extract for the new project, as an uploaded extract is
 * imported; the project opens meanwhile. When it cannot be queued, says so in `skipped`.
 * Output: the kinds of data a job is still bringing in ("osm").
 */
export async function queueMapExtract(
  geodata: GeodataService | undefined,
  logger: Logger,
  actor: ProjectActor,
  newId: string,
  fetchedData: FetchedData | null,
  skipped: string[],
): Promise<string[]> {
  // The map extract is imported by a job, as an uploaded extract is; the project opens meanwhile.
  const jobs: string[] = [];
  if (fetchedData?.osm) {
    let queued = false;
    try {
      queued = !!(await geodata?.restoreOsm(actor, newId, fetchedData.osm.body, fetchedData.osm.index));
    } catch (e) {
      logger.warn(`mslab import: the map extract was not queued: ${(e as Error).message}`);
    }
    if (!queued) skipped.push("the map extract: it could not be imported here");
    else jobs.push("osm");
  }
  return jobs;
}
