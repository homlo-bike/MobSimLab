/**
 * Where a point of the track topology lies on the map: a chainage along a topology section
 * (contracts/rail-topology.schema.json: `sections[].geometry` in metres east and north of `origin`), for the
 * advice's "Show on the map".
 */
import { railLonLat } from "../area/outside";
import type { LonLat } from "../street-lines/types";

type Section = { id: string; length_m: number; geometry: [number, number][] };

/** Finds the map position of a chainage on a track. */
export type Locate = (track: string, atM: number) => LonLat | null;

/**
 * Purpose: a locator for a topology export, or null when the text is not a topology with an origin.
 * Inputs: the topology JSON text. The chainage is scaled to the drawn centre line (it may differ slightly
 * from the section length).
 */
export function topologyLocator(text: string | null): Locate | null {
  if (!text) return null;
  let doc: { origin?: LonLat; sections?: Section[] };
  try {
    doc = JSON.parse(text) as typeof doc;
  } catch {
    return null;
  }
  const origin = doc.origin;
  if (!origin || !Array.isArray(doc.sections)) return null;
  // Each section's drawn length up to each point, worked out once: a replay asks for thousands of places.
  const byId = new Map(
    doc.sections.map((s) => {
      const g = s.geometry ?? [];
      const upTo = [0];
      for (let i = 1; i < g.length; i++)
        upTo.push(upTo[i - 1]! + Math.hypot(g[i]![0] - g[i - 1]![0], g[i]![1] - g[i - 1]![1]));
      return [s.id, { s, upTo }] as const;
    }),
  );
  return (track, atM) => {
    const found = byId.get(track);
    const g = found?.s.geometry;
    if (!found || !g || g.length === 0) return null;
    const { s, upTo } = found;
    const drawn = upTo[upTo.length - 1]!;
    const left = s.length_m > 0 ? (Math.max(0, Math.min(atM, s.length_m)) / s.length_m) * drawn : 0;
    // The first segment that reaches `left` (a segment of no length is passed over).
    let lo = 0;
    let hi = g.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (upTo[mid]! < left) lo = mid;
      else hi = mid;
    }
    while (hi > 0 && hi < g.length && upTo[hi]! - upTo[hi - 1]! <= 0) hi++;
    if (g.length === 1 || hi >= g.length) {
      const last = g[g.length - 1]!;
      return railLonLat(origin, last[0], last[1]);
    }
    const i = hi - 1;
    const d = upTo[hi]! - upTo[i]!;
    const k = Math.max(0, Math.min(1, (left - upTo[i]!) / d));
    const [a, b] = [g[i]!, g[hi]!];
    return railLonLat(origin, a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k);
  };
}
