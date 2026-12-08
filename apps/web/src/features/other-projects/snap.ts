import type { Map as MapLibreMap } from "maplibre-gl";
import type { LonLat } from "./snapshot";

/**
 * The stops and stations of the other projects shown on the map now (#319), so a new stop or station placed close
 * to one of them snaps onto it. Set by the other projects' layers; read by the tools that place stops and stations.
 */
let points: readonly { lonlat: LonLat; name: string }[] = [];

/** How close a click must be to a stop or station of another project to snap onto it, px. */
export const SNAP_PX = 12;

/** Purpose: replace the points new stops and stations snap to. */
export function setOtherProjectSnapPoints(next: readonly { lonlat: LonLat; name: string }[]): void {
  points = next;
}

/**
 * Purpose: the stop or station of another project shown on the map nearest to a point, within SNAP_PX on screen.
 * Inputs: the map (for screen distances) and the point. Output: its place and name, or null when none is close.
 */
export function snapToOtherProjects(
  map: Pick<MapLibreMap, "project">,
  at: LonLat,
): { lonlat: LonLat; name: string } | null {
  if (!points.length) return null;
  const a = map.project(at);
  let best: { lonlat: LonLat; name: string } | null = null;
  let bestD = SNAP_PX;
  for (const p of points) {
    const b = map.project(p.lonlat);
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (d <= bestD) {
      best = p;
      bestD = d;
    }
  }
  return best;
}

/** Purpose: where a new stop or station goes: onto another project's stop or station close by, else where clicked. */
export function snappedOr(map: Pick<MapLibreMap, "project"> | null | undefined, at: LonLat): LonLat {
  if (!map) return at;
  return snapToOtherProjects(map, at)?.lonlat ?? at;
}
