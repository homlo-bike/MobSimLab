import { sql } from "kysely";
import type { Database } from "../db/database";
import { projectTrack } from "../agents/project-track";

/**
 * Version history of a project's saved parts (db/migrations/0046_drawing_versions.sql): every save keeps the saved
 * document, so a part can be looked at and restored as it was. The projects service calls these inside the
 * transaction of the save, so a save and its version are one.
 */

/** Every version saved this recently is kept, h. */
export const KEEP_ALL_HOURS = 24;
/** Older than KEEP_ALL_HOURS and newer than this, the last version of each hour is kept, days. */
export const KEEP_HOURLY_DAYS = 7;
/** Versions older than this are not kept at all (the part's current version always is), days. */
export const KEEP_DAYS = 90;
/** At most this many versions are listed at once (the next ones with `before`). */
export const MAX_VERSIONS_LISTED = 200;

/** Counts to compare versions of a part by. */
export interface VersionStats {
  stations?: number;
  tracks?: number;
  switches?: number;
  /** Length of the drawn track (corner to corner, each alignment once), km. */
  km?: number;
  lines?: number;
}

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/**
 * Purpose: each stretch of a railway drawing's track once, in local metres and with its length (the graph of
 * project-track.ts holds each stretch both ways). Output: empty when the drawing has no track to follow.
 */
function railwayStretches(doc: unknown) {
  const g = projectTrack(doc);
  if (!g) return { g: null, stretches: [] as { path: [number, number][]; length: number }[] };
  const stretches: { path: [number, number][]; length: number }[] = [];
  for (const [from, edges] of g.edges)
    for (const e of edges) if (from < e.to) stretches.push({ path: e.path, length: e.length });
  return { g, stretches };
}

/**
 * Purpose: the counts a version of a part is compared by. Railway: stations, tracks, switches and km of track;
 * street lines: lines. Output: null for other kinds. Pure.
 */
export function versionStats(kind: string, doc: unknown): VersionStats | null {
  if (kind === "railway") {
    const d = obj(doc);
    const km = railwayStretches(doc).stretches.reduce((s, x) => s + x.length, 0) / 1000;
    return {
      stations: arr(d.stations).length,
      tracks: arr(d.tracks).length,
      switches: arr(d.switches).length,
      km: Math.round(km * 100) / 100,
    };
  }
  if (kind === "street-lines") return { lines: arr(obj(doc).lines).length };
  return null;
}

/**
 * Purpose: a railway version as map features, to preview it: its track (through each track's corner points, so
 * curves are drawn cut short) and its stations. Output: a GeoJSON FeatureCollection in degrees, empty when the
 * drawing has nothing to draw. Pure.
 */
export function railwayPreview(doc: unknown) {
  const { g, stretches } = railwayStretches(doc);
  const features: object[] = [];
  if (g) {
    for (const s of stretches)
      features.push({
        type: "Feature",
        properties: { kind: "track" },
        geometry: { type: "LineString", coordinates: s.path.map((p) => g.toLonLat(p)) },
      });
    for (const s of g.stations)
      features.push({
        type: "Feature",
        properties: { kind: "station", name: s.name },
        geometry: { type: "Point", coordinates: g.toLonLat(s.at) },
      });
  }
  return { type: "FeatureCollection" as const, features };
}

/**
 * Purpose: keep a saved version of a part. Inputs: the transaction of the save; the part, its new version and
 * document, who saved it (and the agent, if one did), and the version it restored, if any.
 * Side effects: one `project.drawing_version` row (an existing row of that version is left as it is), then the
 * part's older versions thinned (thinVersions).
 */
export async function keepVersion(
  tx: Database,
  v: {
    projectId: string;
    kind: string;
    version: number;
    schemaVersion: number;
    json: string;
    doc: unknown;
    savedBy: string | null;
    savedAt: Date;
    agent?: { client: string; tool: string } | null;
    apiTokenId?: string | null;
    restoredFrom?: number | null;
  },
): Promise<void> {
  const stats = versionStats(v.kind, v.doc);
  await tx
    .insertInto("project.drawing_version")
    .values({
      project_id: v.projectId,
      kind: v.kind,
      version: v.version,
      schema_version: v.schemaVersion,
      doc: v.json,
      saved_by: v.savedBy,
      saved_at: v.savedAt,
      agent_client: v.agent?.client ?? null,
      agent_tool: v.agent?.tool ?? null,
      api_token_id: v.apiTokenId ?? null,
      restored_from: v.restoredFrom ?? null,
      stats: stats ? JSON.stringify(stats) : null,
    })
    .onConflict((oc) => oc.columns(["project_id", "kind", "version"]).doNothing())
    .execute();
  await thinVersions(tx, v.projectId, v.kind, v.version);
}

/**
 * Purpose: thin a part's older versions: every version of the last KEEP_ALL_HOURS hours stays; older ones, the last
 * of each hour up to KEEP_HOURLY_DAYS days back, then the last of each day up to KEEP_DAYS days back; older ones go.
 * `keep` (the current version) always stays, and so does the version before it, however old, so the save that
 * replaced a part left alone for months can still be undone.
 * Side effects: deletes the other `project.drawing_version` rows of the part.
 */
export async function thinVersions(
  tx: Database,
  projectId: string,
  kind: string,
  keep: number,
): Promise<void> {
  await sql`
    DELETE FROM project.drawing_version v
    WHERE v.project_id = ${projectId}::uuid AND v.kind = ${kind} AND v.version <> ${keep}
      AND v.saved_at < now() - make_interval(hours => ${KEEP_ALL_HOURS})
      AND ((v.saved_at < now() - make_interval(days => ${KEEP_DAYS}) AND EXISTS (
        SELECT 1 FROM project.drawing_version x
        WHERE x.project_id = v.project_id AND x.kind = v.kind AND x.version > v.version AND x.version <> ${keep}
      )) OR EXISTS (
        SELECT 1 FROM project.drawing_version w
        WHERE w.project_id = v.project_id AND w.kind = v.kind AND w.version > v.version
          AND w.saved_at < now() - make_interval(hours => ${KEEP_ALL_HOURS})
          AND date_trunc(CASE WHEN v.saved_at >= now() - make_interval(days => ${KEEP_HOURLY_DAYS}) THEN 'hour' ELSE 'day' END, w.saved_at)
            = date_trunc(CASE WHEN v.saved_at >= now() - make_interval(days => ${KEEP_HOURLY_DAYS}) THEN 'hour' ELSE 'day' END, v.saved_at)
      ))`.execute(tx);
}

/** Purpose: the highest version a part ever had in its history (0: none), so a part saved again after it was taken away goes on counting. */
export async function lastKeptVersion(tx: Database, projectId: string, kind: string): Promise<number> {
  const r = await tx
    .selectFrom("project.drawing_version")
    .select((eb) => eb.fn.max("version").as("v"))
    .where("project_id", "=", projectId)
    .where("kind", "=", kind)
    .executeTakeFirst();
  return Number(r?.v ?? 0);
}

/** Purpose: whether the history holds a version of a part. */
export async function hasVersion(
  tx: Database,
  projectId: string,
  kind: string,
  version: number,
): Promise<boolean> {
  const r = await tx
    .selectFrom("project.drawing_version")
    .select("version")
    .where("project_id", "=", projectId)
    .where("kind", "=", kind)
    .where("version", "=", version)
    .executeTakeFirst();
  return r !== undefined;
}

/** Versions deleted in one statement by the upkeep. */
const EXPIRE_BATCH = 1000;

/**
 * Purpose: delete the versions older than KEEP_DAYS of every project's parts, a batch at a time, keeping each
 * part's current version, the version before it (so the save that replaced it can still be undone, as thinVersions
 * keeps it) and its newest one (a part taken away keeps its last state, and its version numbers go on from it). thinVersions does the same for one part when it is saved; this reaches parts nobody saves any more.
 * Output: how many were deleted.
 */
export async function deleteExpiredVersions(db: Database, days = KEEP_DAYS): Promise<number> {
  let total = 0;
  for (;;) {
    const { rows } = await sql<{ n: number }>`
      WITH gone AS (
        DELETE FROM project.drawing_version
        WHERE (project_id, kind, version) IN (
          SELECT v.project_id, v.kind, v.version FROM project.drawing_version v
          LEFT JOIN project.drawing d ON d.project_id = v.project_id AND d.kind = v.kind
          WHERE v.saved_at < now() - make_interval(days => ${days})
            AND (d.version IS NULL OR d.version <> v.version)
            AND EXISTS (
              SELECT 1 FROM project.drawing_version x
              WHERE x.project_id = v.project_id AND x.kind = v.kind AND x.version > v.version
                AND (d.version IS NULL OR x.version <> d.version)
            )
          LIMIT ${EXPIRE_BATCH}
        )
        RETURNING 1
      )
      SELECT count(*)::int AS n FROM gone`.execute(db);
    const n = Number(rows[0]?.n ?? 0);
    total += n;
    if (n < EXPIRE_BATCH) return total;
  }
}
