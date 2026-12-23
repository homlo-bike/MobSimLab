/**
 * The ids of a replay's stops (`Replay.stops`, road-sim/replayStops.ts), as the project's network timetable names
 * the stops (`benefits/timetable.ts` `projectTimetable`). Kept apart, with no imports, so the replay engine's worker
 * names stops without loading the network code.
 */

/** Purpose: a rail platform's stop id in the project's network timetable (its rail part is prefixed `rail:`). */
export const railStopId = (platformId: string) => `rail:${platformId}`;

/**
 * Purpose: a street line stop's id in the project's network timetable: the line's own timetable
 * (`journey-planner/network.ts` `streetLineTimetable`) prefixed with the line's index among the project's lines.
 */
export const streetStopId = (lineIndex: number, lineName: string, pointId: number) =>
  `s${lineIndex}:street-${lineName}:${pointId}`;

/** Purpose: the line index and circuit place of a road run stop id (`road:<line>:<point>`); null for any other. */
export function roadStopPlace(id: string): { line: number; point: number } | null {
  const m = /^road:(\d+):(\d+)$/.exec(id);
  return m ? { line: Number(m[1]), point: Number(m[2]) } : null;
}
