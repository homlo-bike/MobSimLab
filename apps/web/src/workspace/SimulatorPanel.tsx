// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ComponentProps, ElementType } from "react";
import type { PreferencesDoc } from "./preferences";
import type { Tab } from "../shell/route";
import { lazyNamed, LoadingScreen } from "../shell/lazy";
import type { Drawings } from "./useDrawings";

const CapacityRun = lazyNamed(() => import("../features/capacity/CapacityRun"), "CapacityRun");
const RoadSimulation = lazyNamed(() => import("../features/road-sim/RoadSimulation"), "RoadSimulation");
const CalendarRun = lazyNamed(() => import("../features/calendar-run/CalendarRun"), "CalendarRun");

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
  setups: P<typeof RoadSimulation>["setups"];
  junctionSetups: P<typeof RoadSimulation>["junctions"];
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
  setups,
  junctionSetups,
  calendarRuns,
  savedStreet,
  tableFigures,
  costCurrency,
}: SimulatorPanelProps) {
  return (
    <>
      {sim === "test" && (
        <LoadingScreen>
          <CapacityRun
            map={map}
            visuals={preferences?.visuals}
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
            prefs={preferences?.values}
            prefChoices={preferences?.choices}
            visuals={preferences?.visuals}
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
