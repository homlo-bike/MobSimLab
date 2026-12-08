/**
 * A corridor junction's streets as the signal plan needs them (#282): for each street coming in, its direction
 * from the junction, its lanes for cars coming in and its cars an hour, from the street layout the GIS tab
 * draws (OSM with the project's setups).
 */
import type { LonLat } from "../street-lines/types";
import type { JunctionGeometry, LaneGeometry } from "../street-setup/lanes";
import { peakCarsDefault } from "../street-setup/model";
import type { StreetInfo, StreetSetup } from "../street-setup/types";
import { bearing, metres, type ApproachInput } from "./plan";

/** Purpose: the middle of a flat `[lon, lat, …]` ring or path. */
export function middleOf(flat: readonly number[]): LonLat {
  let x = 0;
  let y = 0;
  const n = Math.max(1, Math.floor(flat.length / 2));
  for (let i = 0; i + 1 < flat.length; i += 2) {
    x += flat[i]!;
    y += flat[i + 1]!;
  }
  return [x / n, y / n];
}

function nearest(coords: readonly LonLat[], p: LonLat): number {
  let best = 0;
  let d = Infinity;
  coords.forEach((c, i) => {
    const m = metres(c, p);
    if (m < d) {
      d = m;
      best = i;
    }
  });
  return best;
}

/**
 * Purpose: a junction's streets for the plan.
 * Inputs: the junction's shape; the lanes drawn; the streets by OSM way; the project's street setups.
 * Output: one entry per street coming in (its way, bearing from the junction, car lanes coming in, cars an hour
 * coming in in the busier peak), in the order of the shape's approaches.
 */
export function approachesOf(
  j: JunctionGeometry,
  g: Pick<LaneGeometry, "roads">,
  infos: ReadonlyMap<number, StreetInfo>,
  setups: readonly StreetSetup[],
): ApproachInput[] {
  const centre = middleOf(j.ring);
  return (j.approaches ?? []).map((a) => {
    const at =
      a.stop_line.length >= 2 ? middleOf(a.stop_line) : a.across.length >= 2 ? middleOf(a.across) : centre;
    const info = infos.get(a.way);
    // Vehicles coming in drive along the way when the street lies before the junction on it, else against it.
    let forward = true;
    if (info && info.coords.length >= 2) {
      const k = nearest(info.coords, centre);
      const m = nearest(info.coords, at);
      forward = m < k || (m === k && k === info.coords.length - 1);
    }
    const dir = forward ? "forward" : "backward";
    const lanes = (g.roads.find((r) => r.way === a.way)?.lanes ?? []).filter(
      (l) => l.kind === "traffic" && l.dir === dir,
    ).length;
    const setup = setups.find((s) => s.way === a.way);
    const typical = info ? peakCarsDefault(info.class) : peakCarsDefault("residential");
    const cars = Math.max(setup?.cars_morning_peak ?? typical, setup?.cars_evening_peak ?? typical);
    return {
      way: a.way,
      bearing: Math.round(bearing(centre, at)),
      lanes,
      cars_h: lanes > 0 ? cars : 0,
    };
  });
}
