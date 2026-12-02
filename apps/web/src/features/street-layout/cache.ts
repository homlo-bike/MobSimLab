import { withProject } from "../../geodata/projectData";
import type { TileFetcher } from "../street-lines/types";

/**
 * Street data kept for the open project while the page is open, shared by every map tab: switching from Create to
 * the Simulator or GIS draws the streets already loaded instead of fetching them again. Kept per loader (tests use
 * their own) and per project (the project's import decides what a tile holds).
 */

/** At most this many answers are kept per loader (zoom-14 tiles and overview boxes): about 60 MB of OSM XML. */
const MAX_KEPT = 400;

const kept = new WeakMap<object, Map<string, Promise<string | null>>>();

/** Purpose: the open project's key (its query string), so another project never reads this one's streets. */
const projectKey = () => withProject("");

/**
 * Purpose: an answer kept for the open project, else loaded once (callers asking at the same time share the load).
 * A failed load is not kept, so the next asks again.
 */
export function shared(
  loader: object,
  key: string,
  load: () => Promise<string | null>,
): Promise<string | null> {
  let m = kept.get(loader);
  if (!m) kept.set(loader, (m = new Map()));
  const k = `${projectKey()}|${key}`;
  const hit = m.get(k);
  if (hit) {
    // Most recently used last, so the oldest goes first.
    m.delete(k);
    m.set(k, hit);
    return hit;
  }
  const p = load();
  m.set(k, p);
  p.catch(() => m.get(k) === p && m.delete(k));
  while (m.size > MAX_KEPT) m.delete(m.keys().next().value as string);
  return p;
}

/** Purpose: a street tile, kept for every map tab. */
export function sharedTile(fetchTile: TileFetcher, x: number, y: number): Promise<string> {
  return shared(fetchTile, `tile/${x}/${y}`, () => fetchTile(x, y)) as Promise<string>;
}
