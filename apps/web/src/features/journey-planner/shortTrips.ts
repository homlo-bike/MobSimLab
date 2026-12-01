/**
 * Trips that end short of where their line's trips usually end, such as a train that reverses on the way and whose
 * part after the reversal could not run (Syria test, B084): the journey shows where such a trip really ends.
 */
import type { Timetable } from "./types";

/**
 * Purpose: the trips of a timetable that end at another station than most trips of their line and direction,
 * with the name of the station they end at. Stations are compared by name, so another platform of the usual
 * terminus is no short trip.
 */
export function shortTrips(tt: Timetable | null): Map<string, string> {
  const out = new Map<string, string>();
  if (!tt) return out;
  const names = new Map(tt.stops.map((s) => [s.stop_id, s.stop_name]));
  const endOf = (t: Timetable["trips"][number]) => {
    const last = t.stop_times[t.stop_times.length - 1];
    return last ? (names.get(last.stop_id) ?? null) : null;
  };
  // How often each end occurs, by line and direction.
  const ends = new Map<string, Map<string, number>>();
  for (const t of tt.trips) {
    const end = endOf(t);
    if (end === null) continue;
    const key = `${t.route_id}|${t.direction_id ?? 0}`;
    const counts = ends.get(key) ?? new Map<string, number>();
    counts.set(end, (counts.get(end) ?? 0) + 1);
    ends.set(key, counts);
  }
  const usual = new Map(
    [...ends].map(([key, counts]) => [key, [...counts].sort((a, b) => b[1] - a[1])[0]![0]] as const),
  );
  for (const t of tt.trips) {
    const end = endOf(t);
    if (end !== null && end !== usual.get(`${t.route_id}|${t.direction_id ?? 0}`)) out.set(t.trip_id, end);
  }
  return out;
}
