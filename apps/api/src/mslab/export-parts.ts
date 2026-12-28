import { promisify } from "node:util";
import { gunzip as gunzipCb } from "node:zlib";
import { projectChain } from "../audit/audit.service";
import type { Database } from "../db/database";
import { MAX_FILE_HISTORY, valueState } from "../projects/projects.service";
import { MAX_RESULT_UNPACKED_BYTES } from "../projects/results";
import { VALUE_CHANGED, VALUE_OBJECT, VALUE_REASON } from "../projects/value-history";
import { withTiles } from "../simulation/street-tiles";
import { withRunFiles } from "./attribution";
import {
  type CommentsFile,
  FILES,
  FINISHED_RUN_STATUSES,
  type HistoryFile,
  MSLAB_ZIP_LIMITS,
  type ResultFile,
  RUN_KINDS,
  type RunFile,
} from "./format.mts";

// Off the main thread, so a large project file does not hold up other requests while it is packed.
const gunzip = promisify(gunzipCb);

/** Adds an entry of the file being written: its bytes, or a value written as JSON. */
type Put = (name: string, body: Buffer) => void;
type Add = (name: string, value: unknown) => void;

/**
 * Purpose: write the results the project's tools worked out into the file being saved, when `includeResults`.
 * Output: how many went in. A result that no longer unpacks is left out.
 */
export async function writeResults(
  db: Database,
  id: string,
  includeResults: boolean,
  put: Put,
): Promise<number> {
  // Results the project's tools worked out (format 1.2), so the project opens with them, also in the static
  // viewer, without working them out again.
  const results = !includeResults
    ? []
    : await db
        .selectFrom("project.result")
        .select(["kind", "inputs", "body", "computed_at"])
        .where("project_id", "=", id)
        .orderBy("kind")
        .execute();
  let resultCount = 0;
  for (const r of results) {
    let doc: unknown;
    try {
      doc = JSON.parse(
        (await gunzip(r.body, { maxOutputLength: MAX_RESULT_UNPACKED_BYTES })).toString("utf8"),
      );
    } catch {
      continue;
    }
    const file: ResultFile = {
      kind: r.kind,
      inputs: r.inputs,
      computedAt: r.computed_at.toISOString(),
      doc,
    };
    put(FILES.result(r.kind), Buffer.from(JSON.stringify(file)));
    resultCount++;
  }
  return resultCount;
}

/**
 * Purpose: write the project's finished simulation runs into the file being saved, when `includeRuns`: each run
 * with its network (street tiles put back), lines, replay, saved files and replay parts that fit.
 * Output: how many runs and saved files went in, whether one is a Sim Lab simulation, and the runs' ids.
 */
export async function writeRuns(
  db: Database,
  id: string,
  includeRuns: boolean,
  add: Add,
): Promise<{ runCount: number; runFileCount: number; hasSimulation: boolean; exportedRuns: Set<string> }> {
  let runCount = 0;
  let runFileCount = 0;
  // A simulation of the Sim Lab needs format 1.8.
  let hasSimulation = false;
  // The runs the file carries: a run's comment threads go only with their run.
  const exportedRuns = new Set<string>();
  if (includeRuns) {
    const runs = await db
      .selectFrom("simulation.run as r")
      .leftJoin("simulation.run_replay as rp", "rp.run_id", "r.id")
      // A file keeps each run whole: its street tiles go back into its network (`street-tiles.ts`).
      .leftJoin("simulation.street_tiles as st", "st.id", "r.tiles_id")
      .select([
        "r.id",
        "r.kind",
        "r.status",
        "r.input",
        "r.network",
        "st.data as tiles",
        "r.lines",
        "r.progress",
        "r.result",
        "r.error",
        "r.created_at",
        "r.started_at",
        "r.finished_at",
        "rp.data as replay",
      ])
      .where("r.project_id", "=", id)
      .where("r.status", "in", [...FINISHED_RUN_STATUSES])
      // Line designs (ADR-0049) are not carried: the options planners keep are saved as scenarios.
      .where("r.kind", "in", [...RUN_KINDS])
      .orderBy("r.created_at")
      .execute();
    for (const r of runs) exportedRuns.add(r.id);
    // The files the runs saved next to their results (a demand run's OD matrices), up to the size one file in
    // a .mslab may have.
    const runFiles = runs.length
      ? await db
          .selectFrom("simulation.run_file")
          .select(["run_id", "name", "media_type", "content"])
          .where(
            "run_id",
            "in",
            runs.map((r) => r.id),
          )
          .orderBy("run_id")
          .orderBy("name")
          .execute()
      : [];
    for (const r of runs) {
      const saved = runFiles.filter(
        (f) => f.run_id === r.id && f.content.length <= MSLAB_ZIP_LIMITS.fileBytes,
      );
      for (const f of saved) add(FILES.runFile(r.id, f.name), f.content);
      runFileCount += saved.length;
      const run: RunFile = {
        id: r.id,
        kind: r.kind as RunFile["kind"],
        status: r.status as RunFile["status"],
        input: r.input,
        progress: r.progress ?? null,
        result: withRunFiles(
          r.kind,
          r.result ?? null,
          saved.map((f) => f.name),
        ),
        error: r.error,
        createdAt: r.created_at.toISOString(),
        startedAt: r.started_at?.toISOString() ?? null,
        finishedAt: r.finished_at?.toISOString() ?? null,
      };
      if (saved.length) run.files = saved.map((f) => ({ name: f.name, mediaType: f.media_type }));
      add(FILES.run(r.id), run);
      add(FILES.runNetwork(r.id), withTiles(r.network, r.tiles));
      add(FILES.runLines(r.id), r.lines);
      if (r.replay) add(FILES.runReplay(r.id), r.replay);
      if (r.kind === "simulation") {
        hasSimulation = true;
        const parts = await db
          .selectFrom("simulation.run_replay_part")
          .select(["part", "data"])
          .where("run_id", "=", r.id)
          .orderBy("part")
          .execute();
        for (const p of parts)
          if (p.data.length <= MSLAB_ZIP_LIMITS.fileBytes) add(FILES.runPart(r.id, p.part), p.data);
      }
      runCount++;
    }
  }
  return { runCount, runFileCount, hasSimulation, exportedRuns };
}

/**
 * Purpose: write the project's comments into the file being saved, when `includeComments`; a run's threads only
 * when the run is in `exportedRuns`. Output: how many went in, and whether any needs format 1.7.
 */
export async function writeComments(
  db: Database,
  id: string,
  includeComments: boolean,
  exportedRuns: Set<string>,
  add: Add,
): Promise<{ commentCount: number; commentExtras: boolean }> {
  // Comments with their threads (format 1.5): the names of who wrote and resolved them as text, since the
  // people may not exist on the instance that opens the file.
  let commentCount = 0;
  // A dismissed or archived thread, or a comment an agent wrote, needs format 1.7.
  let commentExtras = false;
  if (includeComments) {
    const rows = await db
      .selectFrom("collab.comment as c")
      .leftJoin("iam.user as a", "a.id", "c.author_id")
      .leftJoin("iam.user as rb", "rb.id", "c.resolved_by")
      .select([
        "c.id",
        "c.object_type",
        "c.object_id",
        "c.parent_id",
        "c.body",
        "c.created_at",
        "c.edited_at",
        "c.resolved_at",
        "c.file_author",
        "c.file_resolved_by",
        "c.status",
        "c.agent_name",
        "c.lng",
        "c.lat",
        "c.object_label",
        "a.display_name as author_name",
        "rb.display_name as resolved_by_name",
      ])
      .where("c.project_id", "=", id)
      .orderBy("c.created_at")
      .orderBy("c.id")
      .execute();
    // A run's threads (and their replies) only with the run, so a file without it carries none of their text.
    const roots = new Map(rows.filter((c) => c.parent_id === null).map((c) => [c.id, c]));
    const kept = rows.filter((c) => {
      const root = c.parent_id === null ? c : roots.get(c.parent_id);
      return !root || root.object_type !== "simulation-run" || exportedRuns.has(root.object_id);
    });
    if (kept.length) {
      const comments: CommentsFile = {
        comments: kept.map((c) => ({
          id: c.id,
          objectType: c.object_type,
          objectId: c.object_id,
          parentId: c.parent_id,
          body: c.body,
          author: (c.author_name ?? c.file_author)?.slice(0, 200) ?? null,
          createdAt: c.created_at.toISOString(),
          editedAt: c.edited_at?.toISOString() ?? null,
          resolvedAt: c.resolved_at?.toISOString() ?? null,
          resolvedBy: c.resolved_at
            ? ((c.resolved_by_name ?? c.file_resolved_by)?.slice(0, 200) ?? null)
            : null,
          ...(c.status === "dismissed" || c.status === "archived" ? { status: c.status } : {}),
          ...(c.agent_name ? { agent: c.agent_name.slice(0, 200) } : {}),
          ...(c.lng !== null && c.lat !== null ? { at: [c.lng, c.lat] as [number, number] } : {}),
          ...(c.object_label ? { label: c.object_label } : {}),
        })),
      };
      add(FILES.comments, comments);
      commentCount = kept.length;
      commentExtras = comments.comments.some(
        (c) => c.status !== undefined || c.agent !== undefined || c.at !== undefined,
      );
    }
  }
  return { commentCount, commentExtras };
}

/**
 * Purpose: write the history of changed values into the file being saved, when `includeHistory`: the project's
 * own changes, newest first, then the history it was opened with. Output: how many entries went in.
 */
export async function writeHistory(
  db: Database,
  id: string,
  includeHistory: boolean,
  add: Add,
): Promise<number> {
  // The history of changed values (format 1.5), newest first: the project's own changes, then the history it
  // was opened with, when it came from a file.
  let historyCount = 0;
  if (includeHistory) {
    const own = await db
      .selectFrom("audit.record as r")
      .leftJoin("iam.user as u", "u.id", "r.actor_id")
      .select(["r.at", "u.display_name", "r.action", "r.object_id", "r.before", "r.after", "r.reason"])
      .where("r.chain", "=", projectChain(id))
      .where("r.object_type", "=", VALUE_OBJECT)
      .where("r.action", "in", [VALUE_CHANGED, VALUE_REASON])
      .orderBy("r.seq", "desc")
      .limit(MAX_FILE_HISTORY)
      .execute();
    const opened = await db
      .selectFrom("project.file_value_history")
      .selectAll()
      .where("project_id", "=", id)
      .orderBy("n")
      .limit(MAX_FILE_HISTORY)
      .execute();
    const entries: HistoryFile["entries"] = [
      ...own
        .filter((r) => r.object_id)
        .map((r) => ({
          id: r.object_id!,
          kind: r.action === VALUE_REASON ? ("reason" as const) : ("changed" as const),
          before: valueState(r.before),
          after: valueState(r.after),
          reason: r.reason?.slice(0, 500) ?? null,
          at: r.at.toISOString(),
          by: r.display_name?.slice(0, 200) ?? null,
        })),
      ...opened.map((r) => ({
        id: r.value_id,
        kind: r.action,
        before: valueState(r.before),
        after: valueState(r.after),
        reason: r.reason,
        at: r.at.toISOString(),
        by: r.by_name,
      })),
    ].slice(0, MAX_FILE_HISTORY);
    if (entries.length) {
      add(FILES.history, { entries } satisfies HistoryFile);
      historyCount = entries.length;
    }
  }
  return historyCount;
}
