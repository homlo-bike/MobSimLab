/**
 * The stops in a replay's stop table (`Replay.stops`), and how they tie to the project's published network.
 *
 * Each producer writes the stops its vehicles call at: the rail engine the platforms (`rail:<platform edge id>`),
 * the system test's street lines their stops (`s<line index>:street-<line name>:<point id>`), both as the
 * project's network timetable names them (`benefits/timetable.ts` `projectTimetable`). The road run's worker does
 * not get the line's point ids, so it names a stop by its line and its place on the circuit
 * (`road:<line index>:<point>`, counted from the line's first end stop as the road run's scenario lists them);
 * `withNetworkStops` turns those into the network's ids from the project's street lines.
 *
 * The merged station of a stop (`ReplayStop.station`) is the ridership grouping's (`benefits/network.ts`
 * `networkOf`), which needs the project's whole current network and its same-name distance; `withStations` sets
 * it when the replay is played against that network.
 */
import { networkOf } from "../benefits/network";
import type { Timetable } from "../journey-planner/types";
import type { SavedStreetLine } from "../street-lines/saved";
import type { Replay } from "./types";
import { roadStopPlace, streetStopId } from "./stopIds";

export { railStopId, roadStopPlace, streetStopId } from "./stopIds";

/**
 * Purpose: a road run replay with its stops named by the project's network timetable ids, and each vehicle's
 * catalogue vehicle, from the project's street lines (by their index, as the run had them). A stop whose line or
 * point is gone, or whose point now has another name (the line changed since the run), keeps its road id. The
 * replay is returned as it is when there is nothing to change.
 */
export function withNetworkStops(r: Replay, streetLines: readonly SavedStreetLine[]): Replay {
  const pointIdOf = (line: number, point: number, name: string): number | null => {
    const l = streetLines[line];
    if (!l) return null;
    const pts = l.view.points;
    const n = pts.length;
    if (point >= n) return null;
    const s = Math.max(
      0,
      pts.findIndex((p) => p.kind === "end_stop"),
    );
    const p = pts[(s + point) % n]!;
    if (p.kind === "via" || (p.name || `Stop ${p.seq + 1}`) !== name) return null;
    return p.id;
  };
  let changed = false;
  const stops = r.stops?.map((st) => {
    const place = roadStopPlace(st.id);
    if (!place) return st;
    const pid = pointIdOf(place.line, place.point, st.name);
    if (pid === null) return st;
    changed = true;
    return { ...st, id: streetStopId(place.line, streetLines[place.line]!.name, pid) };
  });
  const vehicles = r.vehicles.map((v) => {
    // The road run's vehicles (`L<line>v<number>`), whose line index is the line's among the project's.
    if (v.catalogue || !/^L\d+v\d+$/.test(v.id) || !streetLines[v.line]?.vehicle) return v;
    changed = true;
    return { ...v, catalogue: streetLines[v.line]!.vehicle! };
  });
  return changed ? { ...r, ...(stops ? { stops } : {}), vehicles } : r;
}

/**
 * Purpose: a replay with each stop's merged station (`ReplayStop.station`) from the project's network as the
 * replay's station picks group it (`replayNetwork.ts` `replayStations`, from `networkOf`): the station whose stops include the
 * stop's id. A stop not in the network has none. The replay as it is without stops or a network.
 */
export function withStations(r: Replay, timetable: Timetable | null, sameNameM: number): Replay {
  if (!r.stops?.length || !timetable) return r;
  const stationOf = new Map<string, string>();
  for (const s of networkOf(timetable, sameNameM).stations)
    for (const id of s.stopIds) stationOf.set(id, s.id);
  return {
    ...r,
    stops: r.stops.map((st) => {
      const out = { ...st };
      const station = stationOf.get(st.id);
      if (station) out.station = station;
      else delete out.station;
      return out;
    }),
  };
}
