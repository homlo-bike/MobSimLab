/**
 * The stations a replay's pop-ups can open: the project's published network, its stops grouped into stations
 * as the benefit tables and the ridership estimate group them (`benefits/network.ts` `networkOf`), so a bus stop
 * and the metro platforms of one interchange are one station. The Sim Lab gives the timetable through
 * `ReplayNetwork`, so the replay player reads it without every view in between passing it on.
 */
import { createContext, useContext, useMemo } from "react";
import { networkOf } from "../benefits/network";
import type { Timetable } from "../journey-planner/types";
import type { LonLat } from "../street-lines/types";
import { LIBRARY_SAME_NAME_M } from "../../workspace/preferences";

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
}

/** The project's published network and how near same-name stops are one station (`journey.same_name_station_m`). */
export interface ReplayNetworkValue {
  timetable: Timetable | null;
  sameNameM: number;
}

export const ReplayNetwork = createContext<ReplayNetworkValue>({
  timetable: null,
  sameNameM: LIBRARY_SAME_NAME_M,
});

/** Purpose: the stations of a timetable, grouped as the ridership estimate groups them; none without one. */
export function replayStations(tt: Timetable | null, sameNameM: number): ReplayStation[] {
  if (!tt?.stops?.length) return [];
  return networkOf(tt, sameNameM).stations.map((s) => ({
    id: s.id,
    name: s.name,
    at: s.at,
    stopIds: s.stopIds,
    modes: s.modes,
  }));
}

/** Purpose: the stations of the network the Sim Lab gives, worked out again only when it changes. */
export function useReplayStations(): ReplayStation[] {
  const { timetable, sameNameM } = useContext(ReplayNetwork);
  return useMemo(() => replayStations(timetable, sameNameM), [timetable, sameNameM]);
}
