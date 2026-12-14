/**
 * Interchanges between separate stations on the network map: stations with the same name within walking
 * distance of each other (a rail station and the bus stop in front of it, when they are not one station) are
 * joined by a dashed link, as on the transit maps, and the planner can set how far apart they are drawn.
 */
import { distanceM } from "../../map/geo";
import type { Pt } from "./layout";
import type { SchematicNetwork } from "./lines";

/** Stations this close (metres) with the same name are one interchange. */
export const WALK_M = 400;

/** Spacings offered between the stations of an interchange, px of the drawing (0: as laid out). */
export const INTERCHANGE_GAPS = [0, 20, 40, 60] as const;

const nameKey = (s: string) => s.trim().toLocaleLowerCase();

/** Purpose: the pairs of stations `[i, j]` (`i < j`) that form an interchange: same name, within `WALK_M`. */
export function interchangeLinks(net: SchematicNetwork): [number, number][] {
  const byName = new Map<string, number[]>();
  net.stations.forEach((s, i) => {
    const k = nameKey(s.name);
    if (!k) return;
    byName.set(k, [...(byName.get(k) ?? []), i]);
  });
  const out: [number, number][] = [];
  for (const list of byName.values())
    for (let x = 0; x < list.length; x++)
      for (let y = x + 1; y < list.length; y++) {
        const i = list[x]!;
        const j = list[y]!;
        if (distanceM(net.stations[i]!.lonlat, net.stations[j]!.lonlat) <= WALK_M) out.push([i, j]);
      }
  return out;
}

/**
 * Purpose: places with the stations of each interchange `gap` apart (diagram metres), moved evenly about their
 * middle along the line between them; stations the planner placed stay put (the other one moves the whole
 * way). A gap of 0 keeps the places. The input is not changed.
 */
export function spaceInterchanges(
  pos: readonly Pt[],
  links: readonly [number, number][],
  gap: number,
  fixed: readonly boolean[],
): Pt[] {
  const out: Pt[] = pos.map((p) => [p[0], p[1]]);
  if (!(gap > 0)) return out;
  for (const [i, j] of links) {
    if (fixed[i] && fixed[j]) continue;
    const a = out[i]!;
    const b = out[j]!;
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    let d = Math.hypot(dx, dy);
    if (d < 1e-6) {
      dx = 1;
      dy = 0;
      d = 1;
    }
    const ux = dx / d;
    const uy = dy / d;
    const extra = gap - d;
    const wa = fixed[i] ? 0 : fixed[j] ? 1 : 0.5;
    const wb = 1 - wa;
    out[i] = [a[0] - ux * extra * wa, a[1] - uy * extra * wa];
    out[j] = [b[0] + ux * extra * wb, b[1] + uy * extra * wb];
  }
  return out;
}
