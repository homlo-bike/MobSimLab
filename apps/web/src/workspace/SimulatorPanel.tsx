// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ComponentProps, type ElementType, useEffect } from "react";
import type { PreferencesDoc } from "./preferences";
import type { Tab } from "../shell/route";
import { lazyNamed, LoadingScreen } from "../shell/lazy";
import type { Drawings } from "./useDrawings";

const loadCapacity = () => import("../features/capacity/CapacityRun");
const loadRoad = () => import("../features/road-sim/RoadSimulation");
const loadCalendar = () => import("../features/calendar-run/CalendarRun");
const loadJourney = () => import("../features/journey-planner/JourneyPlanner");
const CapacityRun = lazyNamed(loadCapacity, "CapacityRun");
const RoadSimulation = lazyNamed(loadRoad, "RoadSimulation");
const CalendarRun = lazyNamed(loadCalendar, "CalendarRun");

/**
 * Purpose: download the code of every Simulator view in the background once the tab is open, so the first click
 * on another view does not wait for its download (the browser caches the modules; a later import is instant).
 */
function usePrefetchViews() {
  useEffect(() => {
    const go = () => {
      for (const load of [loadCapacity, loadRoad, loadCalendar, loadJourney]) load().catch(() => undefined);
    };
    const w = window as Window & {
      requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(go, { timeout: 2_000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const id = setTimeout(go, 500);
    return () => clearTimeout(id);
  }, []);
}

/** The views of the Simulator tab. */
export type SimView = "test" | "journey" | "road" | "calendar";

type P<C extends ElementType> = ComponentProps<C>;

export type SimulatorPanelProps = {
  /** The open project, or null while it loads. */
  project: object | null;
  drawings: Drawings;
  sim: SimView;
  editable: boolean;
  onTab: (t: Tab) => void;
  map: P<typeof CapacityRun>["map"];
  preferences: PreferencesDoc | null;
  usedRidership: P<typeof CapacityRun>["demandRidership"];
  runs: P<typeof CapacityRun>["runs"];
  results: P<typeof CapacityRun>["results"];
  railway: P<typeof CalendarRun>["railway"];
  streetLines: { lines: NonNullable<P<typeof CapacityRun>["streetLines"]> } | null;
  networkTimetable: NonNullable<P<typeof CapacityRun>["ridership"]>["timetable"];
  regions: NonNullable<P<typeof CapacityRun>["ridership"]>["regions"];
  benefitsDoc: NonNullable<P<typeof CapacityRun>["ridership"]>["doc"];
  roadRuns: P<typeof RoadSimulation>["api"];
  depotsDoc: { depots: NonNullable<P<typeof RoadSimulation>["depots"]> } | null;
  /** The project's Fleet: the street vehicles that get a depot home. */
  fleet: P<typeof CapacityRun>["fleet"];
  setups: P<typeof RoadSimulation>["setups"];
  junctionSetups: P<typeof RoadSimulation>["junctions"];
  /** The GIS tab's signal corridors. */
  corridors: P<typeof RoadSimulation>["corridors"];
  calendarRuns: P<typeof CalendarRun>["api"];
  savedStreet: P<typeof CalendarRun>["streetLines"];
  tableFigures: P<typeof CalendarRun>["tables"];
  /** The currency of the cost tables, for the calendar run's money. */
  costCurrency: P<typeof CalendarRun>["currency"];
};

/**
 * Purpose: the side panel of the Simulator tab's test run, road run and calendar run (the journey planner
 * renders its own panel from the map tools).
 * Inputs: the view shown, the map, and the project's drawings and values the runs read.
 * Outputs: the panel of the view shown.
 * Side effects: the runs save their results and the planner's own boardings through `drawings` and `results`.
 */
export function SimulatorPanel({
  project,
  drawings,
  sim,
  editable,
  onTab,
  map,
  preferences,
  usedRidership,
  runs,
  results,
  railway,
  streetLines,
  networkTimetable,
  regions,
  benefitsDoc,
  roadRuns,
  depotsDoc,
  fleet,
  setups,
  junctionSetups,
  corridors,
  calendarRuns,
  savedStreet,
  tableFigures,
  costCurrency,
}: SimulatorPanelProps) {
  usePrefetchViews();
  return (
    <>
      {sim === "test" && (
        <LoadingScreen>
          <CapacityRun
            map={map}
            visuals={preferences?.visuals}
            depots={depotsDoc?.depots}
            fleet={fleet}
            demandRidership={usedRidership}
            runs={runs}
            results={results}
            canRun={editable}
            railway={railway}
            streetLines={streetLines?.lines}
            prefs={preferences?.values}
            ridership={
              project && drawings.loaded
                ? {
                    timetable: networkTimetable,
                    regions,
                    prefs: preferences?.values,
                    doc: benefitsDoc,
                    country: drawings.doc<{ country?: string | null }>("costs")?.country ?? null,
                  }
                : null
            }
            ownBoardings={benefitsDoc?.boardings}
            onOwnBoardings={
              editable ? (b) => drawings.set("benefits", { ...(benefitsDoc ?? {}), boardings: b }) : undefined
            }
          />
        </LoadingScreen>
      )}
      {sim === "road" && (
        <LoadingScreen>
          <RoadSimulation
            api={roadRuns}
            canRun={editable}
            map={map}
            streetLines={streetLines?.lines}
            depots={depotsDoc?.depots}
            setups={setups}
            junctions={junctionSetups}
            corridors={corridors}
            prefs={preferences?.values}
            prefChoices={preferences?.choices}
            visuals={preferences?.visuals}
            demandRidership={usedRidership}
            ridership={
              project && drawings.loaded
                ? {
                    timetable: networkTimetable,
                    regions,
                    prefs: preferences?.values,
                    doc: benefitsDoc,
                    country: drawings.doc<{ country?: string | null }>("costs")?.country ?? null,
                  }
                : null
            }
            ownBoardings={benefitsDoc?.boardings}
          />
        </LoadingScreen>
      )}
      {sim === "calendar" && (
        <LoadingScreen>
          <CalendarRun
            api={calendarRuns}
            canRun={editable}
            railway={railway}
            streetLines={savedStreet}
            preferences={preferences}
            onPreferences={
              editable && drawings.loaded ? (d: PreferencesDoc) => drawings.set("preferences", d) : undefined
            }
            tables={tableFigures}
            currency={costCurrency}
            onOpenTables={() => onTab("tables")}
            onOpenPreferences={() => onTab("preferences")}
          />
        </LoadingScreen>
      )}
    </>
  );
}
