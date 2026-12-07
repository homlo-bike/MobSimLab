/**
 * A rail line's running time one way, from the planner's line report, the same in every table that shows it.
 */
import type { LineReport } from "./types";

/**
 * Purpose: a line's running time one way: the mean of the first trip of each direction that runs, or the one
 * direction that runs. A line whose trips run one way only showed half its running time when the missing
 * direction counted as 0 (Syria IC1b: 59.6 min at 206 km/h in Tables, 119 min on the strip map).
 * Output: seconds, or 0 when no trip runs.
 */
export function oneWayS(r: Pick<LineReport, "outbound_s" | "return_s">): number {
  const ways = [r.outbound_s, r.return_s].filter((s): s is number => typeof s === "number" && s > 0);
  return ways.length ? ways.reduce((a, b) => a + b, 0) / ways.length : 0;
}

/** Purpose: a line's running time there and back (one way twice when only one way runs), s; null when none runs. */
export function roundTripS(r: Pick<LineReport, "outbound_s" | "return_s">): number | null {
  const s = oneWayS(r);
  return s > 0 ? 2 * s : null;
}
