import { get, send } from "../session/api";
import { withApiMsg } from "../i18n/engine";
import { type Drawing, DrawingConflict, type DrawingKind, DrawingSaveError } from "./drawings";

/** Counts a version is compared by (railway: stations, tracks, switches, km; street lines: lines). */
export interface VersionStats {
  stations?: number;
  tracks?: number;
  switches?: number;
  km?: number;
  lines?: number;
}

/** One kept version of a part of a project (apps/api/src/projects/drawing-versions.ts). */
export interface DrawingVersion {
  version: number;
  savedAt: string;
  savedBy: { id: string; displayName: string | null } | null;
  /** The agent that saved it for its person; null when the person saved it. */
  agent: { client: string; tool: string | null } | null;
  /** The version this one restored; null for an ordinary save. */
  restoredFrom: number | null;
  stats: VersionStats | null;
}

/** A part's kept versions, newest first, and the parts that have versions. */
export interface DrawingVersions {
  parts: { kind: DrawingKind; versions: number }[];
  /** The part's version now; null when it is not saved now. */
  current: number | null;
  versions: DrawingVersion[];
  /** There are older versions: ask again with `before`. */
  more: boolean;
  /** The caller may delete the part's older versions (Owners). */
  canDeleteOlder?: boolean;
}

const path = (projectId: string, kind: DrawingKind) =>
  `/api/projects/${encodeURIComponent(projectId)}/drawings/${kind}/versions`;

/** Purpose: the kept versions of a part, newest first; `before` lists the ones older than that version. */
export function loadVersions(
  projectId: string,
  kind: DrawingKind,
  before?: number,
): Promise<DrawingVersions> {
  return get<DrawingVersions>(`${path(projectId, kind)}${before ? `?before=${before}` : ""}`);
}

/** Purpose: a railway version as GeoJSON (its track and stations), to preview it on the map. */
export async function loadVersionPreview(
  projectId: string,
  version: number,
): Promise<GeoJSON.FeatureCollection> {
  return (
    await get<{ preview: GeoJSON.FeatureCollection }>(`${path(projectId, "railway")}/${version}/preview`)
  ).preview;
}

/**
 * Purpose: restore a kept version of a part: the server saves it again as a new version. Inputs: the version to
 * restore and the version this window has open. Output: the saved part. Throws DrawingConflict when someone saved
 * since, DrawingSaveError otherwise.
 */
export async function restoreVersion(
  csrf: string,
  projectId: string,
  kind: DrawingKind,
  version: number,
  baseVersion: number | null,
): Promise<Drawing> {
  let res: Response;
  try {
    res = await fetch(`${path(projectId, kind)}/${version}/restore`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      body: JSON.stringify({ baseVersion }),
    });
  } catch {
    throw new DrawingSaveError("no connection to the server", true);
  }
  const body = (await res.json().catch(() => ({}))) as {
    drawing?: Drawing;
    current?: Drawing | null;
    message?: string | string[];
  };
  if (res.status === 409) throw new DrawingConflict(body.current ?? null);
  if (!res.ok || !body.drawing) {
    const msg = Array.isArray(body.message) ? body.message.join("; ") : body.message;
    throw withApiMsg(new DrawingSaveError(msg ?? `restore failed: ${res.status}`, false), body);
  }
  return body.drawing;
}

/** Purpose: delete every kept version of a part except its current one (Owners). Output: how many were deleted. */
export async function deleteOlderVersions(
  csrf: string,
  projectId: string,
  kind: DrawingKind,
): Promise<number> {
  return (await send<{ deleted: number }>("DELETE", path(projectId, kind), csrf)).deleted;
}
