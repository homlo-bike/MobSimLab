/**
 * What the replay's pop-ups work their passenger figures out from (`road-sim/replayRiders.ts`), for a simulation
 * run with the ridership estimates: the same passenger loads and boardings as the run's results tables
 * (`archive.ts`), worked out when a replay opens.
 */
import { useMemo, useRef } from "react";
import { riderShare } from "../calendar-run/model";
import type { LineInfo } from "../capacity/types";
import type { ReplayRidersSource } from "../road-sim/replayRiders";
import { calendarFrom, type DayTypeId, weekendOf } from "../../workspace/calendar";
import type { PreferencesDoc } from "../../workspace/preferences";
import type { SimulationDetail } from "./api";
import { type ArchiveInputs, simulationBoardings, simulationLoads } from "./archive";

/**
 * Purpose: the riders of an average weekend day and of a holiday as a share of a weekday's: the mean of the two
 * weekend day types' shares (`benefit.ridership.saturday_share` and `sunday_share`), or the main rest day's in a
 * one-day weekend; the holiday share.
 */
export function dayShares(preferences: PreferencesDoc | null | undefined): {
  weekend: number;
  holiday: number;
} {
  const prefs = preferences?.values;
  const sunday = riderShare("sunday", prefs);
  const weekend =
    weekendOf(calendarFrom(preferences)).second !== undefined
      ? (riderShare("saturday", prefs) + sunday) / 2
      : sunday;
  return { weekend, holiday: riderShare("holiday", prefs) };
}

/** Purpose: a source for a replay of one day type: its riders as a share of a weekday's (a test: a weekday's). */
export function forDayType(
  source: ReplayRidersSource | null,
  dayType: DayTypeId | "test" | null,
  preferences: PreferencesDoc | null | undefined,
): ReplayRidersSource | null {
  if (!source) return null;
  const share = dayType && dayType !== "test" ? riderShare(dayType, preferences?.values) : 1;
  return share === source.dayShare ? source : { ...source, dayShare: share };
}

/**
 * Purpose: the replay's passenger source of a simulation, worked out again when what the loads come from changes;
 * null for a run without the ridership estimates (its results have no loads either).
 * Inputs: the simulation (its capacity periods give the rail lines' trains per hour), what the loads are worked
 * out from (as the results tables have it), the project's preferences.
 */
export function useReplayRidersSource(
  sim: SimulationDetail,
  riders: ArchiveInputs,
  preferences: PreferencesDoc | null | undefined,
): ReplayRidersSource | null {
  const ridersRef = useRef(riders);
  ridersRef.current = riders;
  const withRiders = sim.simulation.checks.ridership;
  const capacity = sim.result?.capacity;
  const shares = useMemo(() => dayShares(preferences), [preferences]);
  // The loads and boardings keep their identity while only the shares change, so they are not worked out again.
  const work = useMemo(() => {
    if (!withRiders) return null;
    // Each rail line's plan with its trains per hour through the day, from any period it ran in.
    const infos = new Map<string, LineInfo>();
    for (const cap of Object.values(capacity ?? {}))
      for (const l of cap.lines) if (!infos.has(l.info.id)) infos.set(l.info.id, l.info);
    return {
      loads: (w: { from_s: number; to_s: number }) =>
        simulationLoads(ridersRef.current, [...infos.values()], w),
      boardings: () => simulationBoardings(ridersRef.current),
    };
    // Worked out again once what the loads come from has loaded, as the results tables are.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    withRiders,
    capacity,
    riders.railway,
    riders.streetLines,
    riders.prefs,
    riders.ridership?.timetable,
    riders.ridership?.regions,
    riders.ridership?.doc,
    riders.ridership?.country,
    riders.demandRidership,
    riders.ownBoardings,
  ]);
  return useMemo(() => (work ? { ...work, shares, dayShare: 1 } : null), [work, shares]);
}
