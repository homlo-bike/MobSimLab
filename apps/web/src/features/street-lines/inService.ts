/**
 * A street line's vehicles in service on a weekday, counted one way for every place that shows it: Tables,
 * costs, the strip map and the depots.
 */
import { paramValue } from "../costs/params";
import { streetBlocks } from "../timetables/blocks";
import { fullTiming } from "./modes";
import { lineInput, type SavedStreetLine } from "./saved";
import { lineStats } from "./summary";

/**
 * Purpose: a street line's vehicle blocks on a weekday, chained as in the Timetables tab (layover at each end,
 * depot runs when the line has a depot). Output: the number of blocks, or null when the line has no timetable.
 */
export function streetBlockCount(l: SavedStreetLine, layoverMin: number, maxWaitMin: number): number | null {
  const input = lineInput(l);
  // A route saved before directions were kept has no timetable to chain.
  if (!input || !Array.isArray(l.view.directions)) return null;
  const blocks = streetBlocks({ line: input, layoverMin, hasDepot: !!(l.depotId || l.depot), maxWaitMin });
  return blocks.length ? blocks.length : null;
}

/**
 * Purpose: a street line's vehicles in service on a weekday. Inputs: the line and the project's values (the
 * library's when absent). Output: its vehicle blocks, as the Timetables tab counts them, or the circuit time
 * over the headway when the line has no timetable; 0 without a route.
 */
export function streetInService(
  l: SavedStreetLine,
  prefs: Readonly<Record<string, number>> | undefined,
): number {
  if (!l.view || l.view.points.length < 2) return 0;
  const timing = fullTiming(l.timing);
  const maxWait = paramValue("timetable.max_terminal_wait_min", "*", prefs ?? undefined)[1];
  return streetBlockCount(l, timing.layoverMin, maxWait) ?? lineStats(l.view, timing).vehicles;
}
