import type { Map as MapLibreMap } from "maplibre-gl";
import type { LonLat } from "./api";
import type { Bbox } from "./drawnBox";

/** Widest view, degrees a side, that tools ask the server about (the limit of `rail-area?bbox=`). */
export const VIEW_SPAN_DEG = 12;

/**
 * Purpose: the box of the map view, for the tools that work in a project without an area yet (one that follows its
 * drawing, with nothing drawn): taking existing railways over, importing population. Inputs: the map. Output:
 * `[west, south, east, north]` rounded in to 0.01°, at most `VIEW_SPAN_DEG` a side round the view's middle, or null
 * without a map. Side effects: none.
 */
export function mapViewBox(map: Pick<MapLibreMap, "getBounds"> | null): Bbox | null {
  const b = map?.getBounds?.();
  if (!b) return null;
  const clip = (lo: number, hi: number, min: number, max: number): [number, number] => {
    const mid = (lo + hi) / 2;
    const half = Math.min(hi - lo, VIEW_SPAN_DEG) / 2;
    return [Math.max(min, mid - half), Math.min(max, mid + half)];
  };
  const [w, e] = clip(b.getWest(), b.getEast(), -180, 180);
  const [s, n] = clip(b.getSouth(), b.getNorth(), -85, 85);
  const up = (x: number) => Math.ceil(x * 100) / 100;
  const down = (x: number) => Math.floor(x * 100) / 100;
  const box: Bbox = [up(w), up(s), down(e), down(n)];
  return box[0] < box[2] && box[1] < box[3] ? box : null;
}

/** Purpose: a box as a ring of positions, as the project area's rings are given to the tools. */
export function boxRing([w, s, e, n]: Bbox): LonLat[] {
  return [
    [w, s],
    [e, s],
    [e, n],
    [w, n],
    [w, s],
  ];
}
