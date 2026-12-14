// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DemandDoc } from "../features/demand/zones";
import type { ZoneCentre } from "../features/traffic-counts/csv";
import { type ComponentProps, type ElementType, useEffect } from "react";
import type { PreferencesDoc } from "./preferences";
import type { Tab } from "../shell/route";
import { lazyNamed, LoadingScreen } from "../shell/lazy";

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
  sim: SimView;
  editable: boolean;
  onTab: (t: Tab) => void;
  map: P<typeof SimLabTest>["map"];
  preferences: PreferencesDoc | null;
  railway: P<typeof SimLabTest>["railway"];
  streetLines: { lines: NonNullable<P<typeof SimLabTest>["streetLines"]> } | null;
  depotsDoc: { depots: NonNullable<P<typeof SimLabTest>["depots"]> } | null;
  setups: P<typeof SimLabTest>["setups"];
  junctionSetups: P<typeof SimLabTest>["junctions"];
  /** The GIS tab's signal corridors. */
  corridors: P<typeof SimLabTest>["corridors"];
  simulations: P<typeof SimLabTest>["api"];
  tableFigures: P<typeof SimLabTest>["tables"];
  /** The currency of the cost tables, for the simulation's money. */
  costCurrency: P<typeof SimLabTest>["currency"];
};

/**
 * Purpose: the project's zones with their centres, for an uploaded car matrix (#286): the own zones of the
 * demand model (the middle of each ring) and the zones of the demand run picked in the Tables tab.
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
  sim,
  editable,
  onTab,
  map,
  preferences,
  railway,
  streetLines,
  depotsDoc,
  setups,
  junctionSetups,
  corridors,
  simulations,
  tableFigures,
  costCurrency,
}: SimulatorPanelProps) {
  usePrefetchViews();
  if (sim !== "test") return null;
  return (
    <LoadingScreen>
      <SimLabTest
        api={simulations}
        canRun={editable}
        map={map}
        railway={railway}
        preferences={preferences}
        tables={tableFigures}
        currency={costCurrency}
        onOpenPreferences={() => onTab("preferences")}
        streetLines={streetLines?.lines}
        depots={depotsDoc?.depots}
        setups={setups}
        junctions={junctionSetups}
        corridors={corridors}
      />
    </LoadingScreen>
  );
}
