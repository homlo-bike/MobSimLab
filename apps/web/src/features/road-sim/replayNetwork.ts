/**
 * The stations a replay's pop-ups can open: the project's published network, its stops grouped into stations
 * as the benefit tables and the ridership estimate group them (`benefits/network.ts` `networkOf`), so a bus stop
 * and the metro platforms of one interchange are one station. The Sim Lab gives the timetable through
 * `ReplayNetwork`, so the replay player reads it without every view in between passing it on.
 */
import { createContext, useContext, useMemo } from "react";
import { networkOf } from "../benefits/network";
import type { Timetable } from "../journey-planner/types";
import type { Network } from "../railways/types";
import type { StationStatus } from "../stations/features";
import type { SavedStreetLine } from "../street-lines/saved";
import type { LonLat } from "../street-lines/types";
import { LIBRARY_SAME_NAME_M, type PreferencesDoc } from "../../workspace/preferences";

/** One station of the network as the replay map picks it. */
export interface ReplayStation {
  /** The station's id in `networkOf` (`st<n>`). */
  id: string;
  name: string;
  /** The middle of its stops. */
  at: LonLat;
  /** The timetable stops it joins. */
  stopIds: string[];
  modes: string[];
  /** The lines that call there, in the timetable's order of routes. */
  lines: { id: string; name: string; color: string; mode: string }[];
}

/** The project's published network and how near same-name stops are one station (`journey.same_name_station_m`). */
export interface ReplayNetworkValue {
  timetable: Timetable | null;
  sameNameM: number;
  /**
   * The project's saved street lines, by their index: a road run's replay names its stops by line and place,
   * and these turn them into the network's stop ids (`replayStops.ts` `withNetworkStops`). Also where a street
   * stop's facilities are recorded.
   */
  streetLines?: readonly SavedStreetLine[];
  /** The railway design, where its stations' facilities are recorded. */
  railway?: Network | null;
  /** The project's preference values, for grouping the diagram stations as the Schematic tab does. */
  prefs?: PreferencesDoc["values"];
  /** The special statuses given to stations in the Schematic tab, by the diagram station's key. */
  statuses?: Readonly<Record<string, StationStatus[]>>;
}

export const ReplayNetwork = createContext<ReplayNetworkValue>({
  timetable: null,
  sameNameM: LIBRARY_SAME_NAME_M,
});

/** Purpose: the stations of a timetable, grouped as the ridership estimate groups them; none without one. */
export function replayStations(tt: Timetable | null, sameNameM: number): ReplayStation[] {
  if (!tt?.stops?.length) return [];
  const net = networkOf(tt, sameNameM);
  const lineOf = new Map(net.lines.map((l) => [l.id, l]));
  return net.stations.map((s) => ({
    id: s.id,
    name: s.name,
    at: s.at,
    stopIds: s.stopIds,
    modes: s.modes,
    lines: s.lines.flatMap((id) => {
      const l = lineOf.get(id);
      return l ? [{ id: l.id, name: l.name, color: l.color, mode: l.mode }] : [];
    }),
  }));
}

/** Purpose: the stations of the network the Sim Lab gives, worked out again only when it changes. */
export function useReplayStations(): ReplayStation[] {
  const { timetable, sameNameM } = useContext(ReplayNetwork);
  return useMemo(() => replayStations(timetable, sameNameM), [timetable, sameNameM]);
}
