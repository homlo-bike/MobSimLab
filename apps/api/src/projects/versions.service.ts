import { BadRequestException, NotFoundException } from "@nestjs/common";
import { projectChain } from "../audit/audit.service";
import type { Database } from "../db/database";
import { DRAWING_KINDS, type DrawingKind } from "./drawings";
import {
  lastKeptVersion,
  MAX_VERSIONS_LISTED,
  railwayPreview,
  type VersionStats,
  versionStats,
} from "./drawing-versions";
import type { ProjectDrawingsService } from "./drawings.service";
import type {
  DrawingVersion,
  DrawingVersionDoc,
  FileValueHistoryEntry,
  ProjectActor,
  ProjectDrawing,
  ProjectsCore,
  ValueHistoryEntry,
} from "./projects.service";
import { VALUE_CHANGED, VALUE_OBJECT, VALUE_REASON, type ValueState } from "./value-history";

/** Most changes of an opened file's history kept (`project.file_value_history`). */
export const MAX_FILE_HISTORY = 20_000;

/** Purpose: a value and its reason from an audit record's `before` or `after`. */
export function valueState(v: unknown): ValueState {
  const o = (v ?? {}) as { value?: unknown; reason?: unknown };
  return {
    value: typeof o.value === "number" ? o.value : null,
    reason: typeof o.reason === "string" ? o.reason : null,
  };
}

/**
 * A project's history: the kept versions of its parts (list, open, preview on the map, restore, delete the older
 * ones) and the change history of its values, its own and the one opened from a `.mslab` file. ProjectsService makes
 * it and calls it; controllers and agent tools keep calling ProjectsService.
 */
export class ProjectVersionsService {
  constructor(
    private readonly core: ProjectsCore,
    private readonly drawingService: ProjectDrawingsService,
  ) {}

  /**
   * Purpose: the kept versions of one part of a project, newest first, for anyone who may read the project
   * (db/migrations/0046_drawing_versions.sql). Inputs: the part, and `before` (a version: list only older ones,
   * for the next page). Output: the parts that have kept versions (with how many), the part's current version
   * (null: not saved now), at most MAX_VERSIONS_LISTED versions, and whether there are older ones.
   */
  async drawingVersions(
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
    before?: number,
  ): Promise<{
    parts: { kind: DrawingKind; versions: number }[];
    current: number | null;
    versions: DrawingVersion[];
    more: boolean;
    canDeleteOlder: boolean;
  }> {
    const { role } = await this.core.load(actor, id, "read");
    const parts = await this.core.db
      .selectFrom("project.drawing_version")
      .select(["kind", (eb) => eb.fn.countAll<string>().as("n")])
      .where("project_id", "=", id)
      .groupBy("kind")
      .orderBy("kind")
      .execute();
    const cur = await this.core.db
      .selectFrom("project.drawing as d")
      .leftJoin("iam.user as du", "du.id", "d.updated_by")
      .select(["d.version", "d.doc", "d.updated_at", "d.updated_by", "du.display_name as updated_by_name"])
      .where("d.project_id", "=", id)
      .where("d.kind", "=", kind)
      .executeTakeFirst();
    let q = this.core.db
      .selectFrom("project.drawing_version as v")
      .leftJoin("iam.user as u", "u.id", "v.saved_by")
      .select([
        "v.version",
        "v.saved_at",
        "v.saved_by",
        "u.display_name",
        "v.agent_client",
        "v.agent_tool",
        "v.restored_from",
        "v.stats",
      ])
      .where("v.project_id", "=", id)
      .where("v.kind", "=", kind)
      .orderBy("v.version", "desc")
      .limit(MAX_VERSIONS_LISTED + 1);
    if (before !== undefined) q = q.where("v.version", "<", before);
    const rows = await q.execute();
    const versions: DrawingVersion[] = rows.slice(0, MAX_VERSIONS_LISTED).map((r) => ({
      version: r.version,
      savedAt: r.saved_at.toISOString(),
      savedBy: r.saved_by ? { id: r.saved_by, displayName: r.display_name } : null,
      agent: r.agent_client ? { client: r.agent_client, tool: r.agent_tool } : null,
      restoredFrom: r.restored_from,
      stats: r.stats as VersionStats | null,
    }));
    // A part saved before version history began, or copied or imported, is listed at its current version too.
    if (cur && before === undefined && !versions.some((v) => v.version === cur.version))
      versions.unshift({
        version: cur.version,
        savedAt: cur.updated_at.toISOString(),
        savedBy: cur.updated_by ? { id: cur.updated_by, displayName: cur.updated_by_name } : null,
        agent: null,
        restoredFrom: null,
        stats: versionStats(kind, cur.doc),
      });
    const listed = parts.filter((p) => Object.hasOwn(DRAWING_KINDS, p.kind));
    if (cur && !listed.some((p) => p.kind === kind)) listed.push({ kind, n: "1" });
    return {
      parts: listed.map((p) => ({ kind: p.kind as DrawingKind, versions: Number(p.n) })),
      current: cur?.version ?? null,
      versions,
      more: rows.length > MAX_VERSIONS_LISTED,
      canDeleteOlder: role === "owner",
    };
  }

  /**
   * Purpose: delete every kept version of a part but its current (and newest) one, for good. Owners only. Output: how many
   * versions were deleted. Side effects: audit `project.versions_deleted` (the part and the count).
   */
  async deleteOlderVersions(actor: ProjectActor, id: string, kind: DrawingKind): Promise<number> {
    return this.core.db.transaction().execute(async (tx) => {
      await this.core.load(actor, id, "manage", tx, true);
      const cur = await tx
        .selectFrom("project.drawing")
        .select("version")
        .where("project_id", "=", id)
        .where("kind", "=", kind)
        .executeTakeFirst();
      // The newest version stays too: a part taken away keeps its last state, and its numbers go on from it.
      const keep = [await lastKeptVersion(tx, id, kind), ...(cur ? [cur.version] : [])];
      const q = tx
        .deleteFrom("project.drawing_version")
        .where("project_id", "=", id)
        .where("kind", "=", kind)
        .where("version", "not in", keep);
      const n = Number((await q.executeTakeFirst()).numDeletedRows ?? 0);
      if (n) await this.core.log(actor, id, "project.versions_deleted", null, { kind, versions: n }, tx);
      return n;
    });
  }

  /**
   * Purpose: one kept version of a part with its document, for anyone who may read the project; the current
   * version too when it was saved before version history began. 404 when that version is not kept.
   */
  async drawingVersion(
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
    version: number,
  ): Promise<DrawingVersionDoc> {
    await this.core.load(actor, id, "read");
    return this.core.asSeenBy(actor, await this.keptVersion(this.core.db, id, kind, version));
  }

  /**
   * Purpose: a railway version as map features (track and stations), to preview it on the map. Anyone who may
   * read the project. 404 when that version is not kept; 400 for another kind of part.
   */
  async drawingVersionPreview(actor: ProjectActor, id: string, kind: DrawingKind, version: number) {
    if (kind !== "railway")
      throw new BadRequestException("only railway versions can be previewed on the map");
    const v = await this.drawingVersion(actor, id, kind, version);
    return railwayPreview(v.doc);
  }

  /**
   * Purpose: restore a kept version of a part: its document is saved again as a new version (so a restore can be
   * undone by restoring the version before it). Owners and Editors. Inputs: the part, the version to restore and
   * `baseVersion`, the version the caller has open (as for a save).
   * Output: the saved part. Side effects: as saveDrawing, with `restoredFrom` in its version and audit entry; 409
   * when someone saved since `baseVersion`; 404 when that version is not kept.
   */
  async restoreDrawingVersion(
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
    version: number,
    baseVersion: number | null,
  ): Promise<ProjectDrawing> {
    await this.core.load(actor, id, "edit");
    const v = await this.keptVersion(this.core.db, id, kind, version);
    const ok = (DRAWING_KINDS[kind].schema as { safeParse(x: unknown): { success: boolean } }).safeParse(
      v.doc,
    );
    if (!ok.success) throw new BadRequestException("this version can no longer be opened by the app");
    return this.drawingService.saveDrawing(actor, id, kind, v.doc, baseVersion, { restoredFrom: version });
  }

  /** Purpose: a kept version of a part, or its current one when the history does not hold it; 404 when neither. */
  private async keptVersion(
    db: Database,
    id: string,
    kind: DrawingKind,
    version: number,
  ): Promise<DrawingVersionDoc> {
    const r = await db
      .selectFrom("project.drawing_version")
      .select(["version", "doc", "saved_at"])
      .where("project_id", "=", id)
      .where("kind", "=", kind)
      .where("version", "=", version)
      .executeTakeFirst();
    if (r) return { kind, version: r.version, savedAt: r.saved_at.toISOString(), doc: r.doc };
    const cur = await db
      .selectFrom("project.drawing")
      .select(["version", "doc", "updated_at"])
      .where("project_id", "=", id)
      .where("kind", "=", kind)
      .where("version", "=", version)
      .executeTakeFirst();
    if (!cur) throw new NotFoundException("that version is no longer kept");
    return { kind, version: cur.version, savedAt: cur.updated_at.toISOString(), doc: cur.doc };
  }

  /**
   * Purpose: the history of changed values opened from a `.mslab` file (read-only), newest first, for anyone who
   * may read the project. Output: at most 20 000 changes; empty for a project not opened from a file.
   */
  async fileValueHistory(actor: ProjectActor, id: string): Promise<FileValueHistoryEntry[]> {
    await this.core.load(actor, id, "read");
    const rows = await this.core.db
      .selectFrom("project.file_value_history")
      .selectAll()
      .where("project_id", "=", id)
      .orderBy("n")
      .limit(MAX_FILE_HISTORY)
      .execute();
    return rows.map((r) => ({
      n: r.n,
      id: r.value_id,
      kind: r.action,
      before: valueState(r.before),
      after: valueState(r.after),
      reason: r.reason,
      at: r.at.toISOString(),
      byName: r.by_name,
      fromFile: true,
    }));
  }

  /**
   * Purpose: the change history of the project's values, newest first, for anyone who may read the project.
   * Inputs: `valueId` limits it to one assumption id; `before` (a `seq`) pages back; `limit` at most 500.
   * Output: who changed which value when, from what to what, and why.
   */
  async valueHistory(
    actor: ProjectActor,
    id: string,
    opts: { valueId?: string; before?: number; limit: number },
  ): Promise<ValueHistoryEntry[]> {
    await this.core.load(actor, id, "read");
    let q = this.core.db
      .selectFrom("audit.record as r")
      .leftJoin("iam.user as u", "u.id", "r.actor_id")
      .select([
        "r.seq",
        "r.at",
        "r.actor_id",
        "u.display_name",
        "r.action",
        "r.object_id",
        "r.before",
        "r.after",
        "r.reason",
      ])
      .where("r.chain", "=", projectChain(id))
      .where("r.object_type", "=", VALUE_OBJECT)
      .where("r.action", "in", [VALUE_CHANGED, VALUE_REASON]);
    if (opts.valueId) q = q.where("r.object_id", "=", opts.valueId);
    if (opts.before !== undefined) q = q.where("r.seq", "<", String(opts.before));
    const rows = await q.orderBy("r.seq", "desc").limit(opts.limit).execute();
    const state = valueState;
    return rows.map((r) => ({
      seq: Number(r.seq),
      id: r.object_id ?? "",
      kind: r.action === VALUE_REASON ? "reason" : "changed",
      before: state(r.before),
      after: state(r.after),
      reason: r.reason,
      at: r.at.toISOString(),
      by: r.actor_id ? { id: r.actor_id, displayName: r.display_name } : null,
    }));
  }
}
