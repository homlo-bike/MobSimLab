/**
 * Other projects shown as read-only map layers (#319) are kept as snapshots in this project's `other-projects`
 * drawing. A snapshot is data of another project, so each reader gets only the snapshots of projects they may open
 * themselves: the others come as the layer's name and settings with an empty snapshot and `unavailable: true`
 * (code review 2026-12-21, H5; product owner chose this). The stored snapshot stays, for those who may open its
 * project, and a save of the document keeps it for the layers the saver was not shown.
 */

export const OTHER_PROJECTS_KIND = "other-projects";

const EMPTY_SNAPSHOT = { lines: [], stops: [], depots: [], tracks: [] };

type Layer = Record<string, unknown> & { projectId?: unknown };

/** Purpose: the layers of an `other-projects` document, or null when it holds none. */
function layersOf(doc: unknown): Layer[] | null {
  if (!doc || typeof doc !== "object") return null;
  const layers = (doc as { layers?: unknown }).layers;
  return Array.isArray(layers) ? (layers as Layer[]) : null;
}

/**
 * Purpose: an `other-projects` document as one reader may see it. Inputs: the document; `canOpen`, whether the
 * reader may open a project (asked once per project); `drop`, to leave those layers out altogether (a copy or a file
 * of the reader's own). Output: a copy in which the layers of projects the reader may not open have an empty snapshot
 * and `unavailable: true` (or are left out); the document itself when nothing is hidden.
 */
export async function otherProjectsAsSeen(
  doc: unknown,
  canOpen: (projectId: string) => Promise<boolean>,
  drop = false,
): Promise<unknown> {
  const layers = layersOf(doc);
  if (!layers?.length) return doc;
  const out: Layer[] = [];
  let hidden = false;
  for (const l of layers) {
    if (typeof l.projectId === "string" && (await canOpen(l.projectId))) out.push(l);
    else {
      hidden = true;
      if (!drop) out.push({ ...l, snapshot: EMPTY_SNAPSHOT, unavailable: true });
    }
  }
  return hidden ? { ...(doc as object), layers: out } : doc;
}

/**
 * Purpose: the `other-projects` document to store when someone saves one. A layer sent as `unavailable` was hidden
 * from the saver: it keeps the snapshot stored for that project, or is left out when none is stored. Other layers are kept as sent. Inputs: the document sent, the one stored (or null).
 */
export function keepHiddenSnapshots(sent: unknown, stored: unknown): unknown {
  const layers = layersOf(sent);
  if (!layers?.some((l) => l.unavailable === true)) return sent;
  const before = new Map((layersOf(stored) ?? []).map((l) => [l.projectId, l]));
  const out: Layer[] = [];
  for (const l of layers) {
    if (l.unavailable !== true) {
      out.push(l);
      continue;
    }
    const old = before.get(l.projectId);
    if (!old) continue;
    const rest = { ...l };
    delete rest.unavailable;
    out.push({ ...rest, snapshot: old.snapshot, takenAt: old.takenAt });
  }
  return { ...(sent as object), layers: out };
}
