import { get, timeoutSignal } from "../session/api";
import { withApiMsg } from "../i18n/engine";

/** What a project keeps drawings of (apps/api/src/projects/drawings.ts). */
export type DrawingKind =
  | "street-lines"
  | "railway"
  | "street-setups"
  | "junction-setups"
  | "signal-corridors"
  | "traffic-counts"
  | "preferences"
  | "rail-timetable"
  | "gtfs-network"
  | "costs"
  | "schematic"
  | "benefits"
  | "regions"
  | "scenarios"
  | "cargo-bike"
  | "plugin-lines"
  | "depots"
  | "fleet"
  | "demand"
  | "fares"
  | "appraisal"
  | "other-projects"
  | "story";

/** Every kind, to check a kind that came from elsewhere (the live connection). */
export const DRAWING_KINDS: ReadonlySet<string> = new Set<DrawingKind>([
  "street-lines",
  "railway",
  "street-setups",
  "junction-setups",
  "signal-corridors",
  "traffic-counts",
  "preferences",
  "rail-timetable",
  "gtfs-network",
  "costs",
  "schematic",
  "benefits",
  "regions",
  "scenarios",
  "cargo-bike",
  "plugin-lines",
  "depots",
  "fleet",
  "demand",
  "fares",
  "appraisal",
  "other-projects",
  "story",
] satisfies DrawingKind[]);

/** One saved drawing as the API returns it. */
export interface Drawing<T = unknown> {
  kind: DrawingKind;
  schemaVersion: number;
  doc: T;
  /** The version the next save must be based on. */
  version: number;
  updatedAt: string;
  /** Who saved it last, and the agent when one saved it for that person. */
  updatedBy: {
    id: string;
    displayName: string | null;
    agent?: { client: string; tool: string | null };
  } | null;
}

/** Someone else saved the drawing first; `current` is what they saved (null if it was removed). */
export class DrawingConflict extends Error {
  constructor(readonly current: Drawing | null) {
    super("someone else saved this drawing since you opened it");
  }
}

/** The API refused or could not take a save; `retry` is false when sending the same thing again cannot help. */
export class DrawingSaveError extends Error {
  constructor(
    message: string,
    readonly retry: boolean,
  ) {
    super(message);
  }
}

const path = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/drawings`;

/** A load of a project's drawings that has not finished by then counts as failed, ms. */
export const LOAD_TIMEOUT_MS = 120_000;
/** A save that has no answer by then counts as failed, ms, on top of the time a slow connection needs to send it. */
const SAVE_TIMEOUT_MS = 60_000;
/** The slowest upload a save still waits for, bytes per ms (32 kB/s), so a large railway on a poor line gets through. */
const SLOWEST_BYTES_PER_MS = 32;

/**
 * Purpose: how long a save may take before it counts as failed. Input: the length of its JSON text. Output: ms.
 * A connection that died without saying so (the computer slept, the network changed) never answers.
 */
export const saveTimeoutMs = (length: number) => SAVE_TIMEOUT_MS + Math.ceil(length / SLOWEST_BYTES_PER_MS);

/**
 * Purpose: every drawing saved in a project, by kind, or only the one of `kind`. Kinds never saved are absent.
 * Throws when the server refuses or has not answered in LOAD_TIMEOUT_MS.
 */
export async function loadDrawings(
  projectId: string,
  kind?: DrawingKind,
): Promise<Partial<Record<DrawingKind, Drawing>>> {
  const q = kind ? `?kind=${encodeURIComponent(kind)}` : "";
  const signal = timeoutSignal(LOAD_TIMEOUT_MS);
  try {
    const r = await get<{ drawings?: Partial<Record<DrawingKind, Drawing>> }>(
      `${path(projectId)}${q}`,
      signal,
    );
    return r.drawings ?? {};
  } catch (err) {
    throw signal.aborted ? new Error("no connection to the server") : err;
  }
}

/**
 * Purpose: save one drawing. Inputs: the whole document and the version it was based on (null if none was
 * saved yet). Output: the saved drawing. Throws DrawingConflict on 409 and DrawingSaveError otherwise; a save the
 * server did not answer in time (saveTimeoutMs) can be tried again, although the server may have taken it.
 */
export async function saveDrawing<T>(
  csrf: string,
  projectId: string,
  kind: DrawingKind,
  doc: T,
  baseVersion: number | null,
): Promise<Drawing<T>> {
  const text = JSON.stringify({ doc, baseVersion });
  let res: Response;
  try {
    res = await fetch(`${path(projectId)}/${kind}`, {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      body: text,
      signal: timeoutSignal(saveTimeoutMs(text.length)),
    });
  } catch {
    throw new DrawingSaveError("no connection to the server", true);
  }
  const body = (await res.json().catch((err: unknown) => {
    // An answer cut short (the connection dropped, or the time ran out) says nothing of the save: try again. One
    // that is not JSON is a proxy's error page, judged by its status below.
    if (res.ok && !(err instanceof SyntaxError))
      throw new DrawingSaveError("no connection to the server", true);
    return {};
  })) as {
    drawing?: Drawing<T>;
    current?: Drawing | null;
    message?: string | string[];
  };
  if (res.status === 409) throw new DrawingConflict(body.current ?? null);
  if (!res.ok || !body.drawing) {
    const msg = Array.isArray(body.message) ? body.message.join("; ") : body.message;
    throw withApiMsg(
      new DrawingSaveError(msg ?? `save failed: ${res.status}`, res.status >= 500 || res.status === 429),
      body,
    );
  }
  return body.drawing;
}
