// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DemandDoc } from "../features/demand/zones";
import type { ZoneCentre } from "../features/traffic-counts/csv";
import { type ComponentProps, type ElementType, type ReactNode, useEffect, useMemo } from "react";
import { type PreferencesDoc, sameNameStationM } from "./preferences";
import type { Tab } from "../shell/route";
import { lazyNamed, LoadingScreen } from "../shell/lazy";
import type { Drawings } from "./useDrawings";
import type { DemandRidership } from "../features/demand/ridership";
import type { Boardings, RidershipInput } from "../features/capacity/ridership";
import { ReplayNetwork } from "../features/road-sim/replayNetwork";
import type { SchematicDoc } from "../features/schematic/common";

const loadTest = () => import("../features/sim-lab/SimLabTest");
const loadJourney = () => import("../features/journey-planner/JourneyPlanner");
const SimLabTest = lazyNamed(loadTest, "SimLabTest");

/**
 * Purpose: download the code of every Sim Lab view in the background once the tab is open, so the first click
 * on another view does not wait for its download (the browser caches the modules; a later import is instant).
 */
function usePrefetchViews() {
  useEffect(() => {
    const go = () => {
      for (const load of [loadTest, loadJourney]) load().catch(() => undefined);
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

/** The views of the Sim Lab tab. */
export type SimView = "test" | "journey";

type P<C extends ElementType> = ComponentProps<C>;

export type SimulatorPanelProps = {
  /** The open project, or null while it loads. */
  project: object | null;
  drawings: Drawings;
  results: P<typeof SimLabTest>["results"];
  /** The project's Fleet: the street vehicles that get a depot home. */
  fleet: P<typeof SimLabTest>["fleet"];
  /** The latest full simulation's demand model riders. */
  usedRidership: DemandRidership | null;
  networkTimetable: RidershipInput["timetable"];
  regions: RidershipInput["regions"];
  benefitsDoc: (RidershipInput["doc"] & { boardings?: Boardings }) | null;
  sim: SimView;
  editable: boolean;
  /** Works out the tabs' results from the scenario as drawn when out of date (Run starts it). */
  onCalculate?: () => void;
  /** While the tabs' results are worked out: its progress, with Cancel, as a job line in the message console. */
  calcProgress?: ReactNode;
  /** The full simulation of the scenario shown whose riders the Tables tab reads; null: none. */
  tablesRun?: string | null;
  onTab: (t: Tab) => void;
  map: P<typeof SimLabTest>["map"];
  preferences: PreferencesDoc | null;
  railway: P<typeof SimLabTest>["railway"];
  streetLines: { lines: NonNullable<P<typeof SimLabTest>["streetLines"]> } | null;
  /** The plugin tools' lines by key (the tools that are on): the ferry lines run in the simulation. */
  pluginLines: P<typeof SimLabTest>["pluginLines"];
  depotsDoc: { depots: NonNullable<P<typeof SimLabTest>["depots"]> } | null;
  setups: P<typeof SimLabTest>["setups"];
  junctionSetups: P<typeof SimLabTest>["junctions"];
  /** The GIS tab's signal corridors. */
  corridors: P<typeof SimLabTest>["corridors"];
  simulations: P<typeof SimLabTest>["api"];
  /** Hears the project's simulations each time the list is read. */
  onSimulations?: P<typeof SimLabTest>["onSaved"];
  tableFigures: P<typeof SimLabTest>["tables"];
  /** The currency of the cost tables, for the simulation's money. */
  costCurrency: P<typeof SimLabTest>["currency"];
};

/**
 * Purpose: the project's zones with their centres, for an uploaded car matrix (#286): the own zones of the
 * demand model (the middle of each ring) and the zones of the latest full simulation's demand model.
 */
export function zoneCentres(
  demand: DemandDoc | null | undefined,
  run: { zones?: { id?: string; lonlat: [number, number] }[] } | null | undefined,
): ZoneCentre[] {
  const out = new Map<string, ZoneCentre>();
  for (const z of run?.zones ?? []) if (z.id) out.set(z.id, { id: z.id, lonlat: z.lonlat });
  for (const z of demand?.zones ?? []) {
    const ring = z.ring.slice(0, -1);
    if (!ring.length) continue;
    const lon = ring.reduce((a, p) => a + p[0], 0) / ring.length;
    const lat = ring.reduce((a, p) => a + p[1], 0) / ring.length;
    out.set(z.id, { id: z.id, lonlat: [lon, lat] });
  }
  return [...out.values()];
}

/**
 * Purpose: the side panel of the Sim Lab's Test tab (the journey planner renders its own panel from the map
 * tools).
 * Inputs: the view shown, the map, and the project's drawings and values the simulation reads.
 * Outputs: the panel of the view shown.
 */
export function SimulatorPanel({
  project,
  drawings,
  results,
  fleet,
  usedRidership,
  networkTimetable,
  regions,
  benefitsDoc,
  sim,
  editable,
  onCalculate,
  calcProgress,
  tablesRun = null,
  onTab,
  map,
  preferences,
  railway,
  streetLines,
  pluginLines,
  depotsDoc,
  setups,
  junctionSetups,
  corridors,
  simulations,
  onSimulations,
  tableFigures,
  costCurrency,
}: SimulatorPanelProps) {
  usePrefetchViews();
  // The stations a click on a replay opens.
  const sameNameM = sameNameStationM(preferences?.values);
  const statuses = drawings.doc<SchematicDoc>("schematic")?.statuses;
  const network = useMemo(
    () => ({
      timetable: networkTimetable,
      sameNameM,
      streetLines: streetLines?.lines ?? [],
      railway,
      prefs: preferences?.values,
      statuses,
    }),
    [networkTimetable, sameNameM, streetLines, railway, preferences?.values, statuses],
  );
  if (sim !== "test") return null;
  return (
    <LoadingScreen>
      <ReplayNetwork.Provider value={network}>
        {calcProgress}
        <SimLabTest
          api={simulations}
          {...(onSimulations ? { onSaved: onSimulations } : {})}
          canRun={editable}
          {...(onCalculate ? { onCalculate } : {})}
          tablesRun={tablesRun}
          map={map}
          railway={railway}
          preferences={preferences}
          tables={tableFigures}
          currency={costCurrency}
          onOpenPreferences={() => onTab("preferences")}
          streetLines={streetLines?.lines}
          pluginLines={pluginLines}
          depots={depotsDoc?.depots}
          setups={setups}
          junctions={junctionSetups}
          corridors={corridors}
          results={results}
          fleet={fleet}
          loads={{
            ridership:
              project && drawings.loaded
                ? {
                    timetable: networkTimetable,
                    regions,
                    prefs: preferences?.values,
                    doc: benefitsDoc,
                    country: drawings.doc<{ country?: string | null }>("costs")?.country ?? null,
                  }
                : null,
            demandRidership: usedRidership,
            ownBoardings: benefitsDoc?.boardings,
          }}
        />
      </ReplayNetwork.Provider>
    </LoadingScreen>
  );
}
