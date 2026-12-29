import { useEffect, useMemo, useRef, useState } from "react";
import type { PluginLineInput } from "../features/journey-planner/network";
import type { Network } from "../features/railways/types";
import type { useScenarios } from "../features/scenarios/useScenarios";
import type { StreetLinesDoc } from "../features/street-lines/saved";
import { calculateInBackground } from "../features/timetables/railPublish";
import { pluginLineOf, type SavedPluginLine } from "../kits/saved";
import { useCalcBusy } from "../projects/CalcProgress";
import { cancelCalculations } from "../projects/calcProgress";
import { scenarioCalculatedName, useCalculatedDoc } from "../projects/calculatedDoc";
import type { Tab } from "../shell/route";
import { calendarFrom } from "./calendar";
import type { PreferencesDoc } from "./preferences";

/** What the tabs that calculate read besides the railway, as they were at the last calculation. */
interface CalculatedOthers {
  streetLines: StreetLinesDoc | null;
  pluginLines: Record<string, SavedPluginLine>;
  preferences: PreferencesDoc | null;
}
const noOthers = (d: CalculatedOthers | null) => d === null;
/** Purpose: whether no street line and no plugin line is drawn, so nothing was worked out from them. */
const noLines = (d: CalculatedOthers) => !d.streetLines?.lines.length && !Object.keys(d.pluginLines).length;
/** The preferences without how the map looks, which no result depends on. */
function withoutVisuals(p: PreferencesDoc | null): PreferencesDoc | null {
  if (!p || p.visuals === undefined) return p;
  const rest = { ...p };
  delete rest.visuals;
  return rest;
}
/** The state of the tabs' results Sim Lab's Run decides by. */
interface RunCalcState {
  /** The kept results were read. */
  ready: boolean;
  /** Nothing was worked out yet for the scenario shown. */
  pending: boolean;
  /** They are out of date. */
  stale: boolean;
  /** A calculation runs. */
  busy: boolean;
}

/**
 * Purpose: whether Sim Lab's Run should start the calculation now: the kept results were read and are out of date
 * or were never worked out, and no calculation runs already.
 */
export function runNeedsCalculation(s: RunCalcState) {
  return !s.busy && s.ready && (s.pending || s.stale);
}

/**
 * Purpose: Sim Lab's Run works out the tabs' results of the scenario shown when they need it (`runNeedsCalculation`).
 * A Run asked before the kept results were read, or while a calculation ran, is not forgotten: the results are
 * worked out once they were read and that calculation ended, if they still need it then. Before, such a Run left a
 * scenario never calculated, and Tables showed nothing after it.
 * Inputs: the state of the results now; what they are kept by (the project and scenario shown: a Run waiting
 * for another scenario is dropped when the scenario shown changes); and the calculation's start.
 * Output: what Run calls. Side effects: starts the calculation, at once or later.
 */
export function useRunCalculation(s: RunCalcState, key: string, start: () => void): () => void {
  const [waiting, setWaiting] = useState<string | null>(null);
  const needs = runNeedsCalculation(s);
  const mayStart = s.ready && !s.busy;
  useEffect(() => {
    if (waiting === null) return;
    if (waiting !== key) setWaiting(null);
    else if (mayStart) {
      setWaiting(null);
      if (needs) start();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `start` changes on every render; the state decides
  }, [waiting, key, mayStart, needs]);
  return () => {
    if (needs) start();
    else if (!mayStart) setWaiting(key);
  };
}

/** Purpose: whether a railway has no track, so nothing was calculated from it. */
const noTrack = (r: Network | null) => !r || !r.tracks.length;

/**
 * Purpose: what the tabs that calculate (Schematic, Tables, Preferences) read, as last calculated: the railway
 * and the rest (street lines, cable car and ferry lines, preferences), whether a change made since leaves them out
 * of date, the calculation (Run in Sim Lab starts it) and Cancel.
 * Inputs: the project's id, the open tab, whether the person may change the project, its drawings (as the
 * scenario shows them), the documents read from them, the scenario shown and the project's base scenario. Each
 * scenario keeps its own results, so switching scenario switches them; the base scenario takes over the results
 * a project kept before scenarios kept their own.
 * Output: the railway and the rest as calculated (their state too), the inputs the tabs calculate from, whether
 * the results are out of date or being adopted, whether a calculation runs, `startCalculation` and
 * `cancelCalculation`, and `setPreferencesInTab` for a tab that changes the preferences at once (undefined when
 * it may not).
 * Side effects: reads and keeps the calculated documents with the project; adopts the inputs as calculated while
 * none are kept or nothing is drawn; notes the first change after the project opened; starts and cancels the
 * background calculation.
 */
export function useCalculatedResults({
  projectId,
  tab,
  editable,
  drawings,
  railway,
  streetLines,
  pluginSaved,
  preferences,
  scenario,
  baseScenario,
}: {
  projectId: string;
  tab: Tab;
  editable: boolean;
  drawings: ReturnType<typeof useScenarios>["drawings"];
  railway: Network | null;
  streetLines: StreetLinesDoc | null;
  pluginSaved: Record<string, SavedPluginLine>;
  preferences: PreferencesDoc | null;
  scenario: string;
  baseScenario: string;
}) {
  const former = (name: string) => (scenario === baseScenario ? name : undefined);
  // Something the results are worked out from was changed since the project opened (set further down): they may
  // be out of date now, which the bar at the bottom says on every tab (the project's saved answers are read for
  // that, as when a tab that calculates shows).
  const [inputsChanged, setInputsChanged] = useState<string | null>(null);
  // Tables, Costs, Timetables and Schematic calculate from the railway as last calculated: after a change they
  // show the last results, marked out of date, until the planner recalculates.
  const wantsResults =
    tab === "schematic" ||
    tab === "tables" ||
    tab === "preferences" ||
    // Sim Lab's Run calculates when they are out of date, so it must know whether they are.
    tab === "simulator" ||
    inputsChanged === projectId;
  const calculated = useCalculatedDoc(
    projectId,
    scenarioCalculatedName("railway", scenario),
    railway,
    drawings.loaded,
    noTrack,
    wantsResults,
    former("railway"),
  );
  // What the same tabs read besides the railway: the street lines, the cable car and ferry lines and the
  // preferences (not how the map looks). They too stay as last calculated after a change made elsewhere, until
  // the planner recalculates; a project that kept none yet takes them as they are.
  const liveOthers = useMemo<CalculatedOthers>(
    () => ({ streetLines, pluginLines: pluginSaved, preferences: withoutVisuals(preferences) }),
    [streetLines, pluginSaved, preferences],
  );
  const others = useCalculatedDoc(
    projectId,
    scenarioCalculatedName("others", scenario),
    liveOthers,
    drawings.loaded,
    noOthers,
    wantsResults,
    former("others"),
  );
  useEffect(() => {
    if (others.ready && others.pending) others.adopt(liveOthers);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- adopted once, when the kept answers are ready and none are kept yet
  }, [others.ready, others.pending]);
  // While nothing is drawn, nothing was worked out: a preference changed then makes no result out of date, so a
  // new, empty project does not open with "out of date". Results that were already out of date stay so.
  const nothingDrawn =
    noTrack(railway) &&
    noLines(liveOthers) &&
    (others.doc === null || noLines(others.doc)) &&
    !calculated.stale;
  const othersFresh = useRef(false);
  useEffect(() => {
    if (others.ready && others.stale && nothingDrawn && othersFresh.current) others.adopt(liveOthers);
    else othersFresh.current = others.ready && !others.stale && !others.pending;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `adopt` is stable per project
  }, [others.ready, others.stale, others.pending, nothingDrawn, liveOthers]);
  const keptOthers = others.stale ? others.doc : null;
  const calcStreetLines = keptOthers ? keptOthers.streetLines : streetLines;
  const calcPluginSaved = keptOthers ? keptOthers.pluginLines : pluginSaved;
  const calcPreferences = useMemo(
    () =>
      keptOthers
        ? keptOthers.preferences
          ? ({ ...keptOthers.preferences, visuals: preferences?.visuals } as PreferencesDoc)
          : null
        : preferences,
    [keptOthers, preferences],
  );
  const calcPluginLineList = useMemo(
    () =>
      Object.values(calcPluginSaved)
        .map(pluginLineOf)
        .filter((l): l is PluginLineInput => l !== null),
    [calcPluginSaved],
  );
  // A preference changed in a tab that shows the results applies at once, there and in the project. While the
  // preferences changed elsewhere wait for Recalculate, the tabs do not change them.
  const prefsAsCalculated =
    !keptOthers || JSON.stringify(keptOthers.preferences) === JSON.stringify(liveOthers.preferences);
  const setPreferencesInTab =
    editable && prefsAsCalculated
      ? (d: PreferencesDoc) => {
          drawings.set("preferences", d);
          others.adopt({ ...(keptOthers ?? liveOthers), preferences: withoutVisuals(d) });
        }
      : undefined;
  const resultsStale = calculated.stale || others.stale;
  // The render before the effect above adopts the change made while nothing is drawn: no warning in the console.
  const othersAdopting = others.ready && others.stale && nothingDrawn && othersFresh.current;
  const inputsAtOpen = useRef<{ project: string; railway: Network | null; others: CalculatedOthers } | null>(
    null,
  );
  useEffect(() => {
    if (!drawings.loaded) return;
    const at = inputsAtOpen.current;
    if (at?.project !== projectId) inputsAtOpen.current = { project: projectId, railway, others: liveOthers };
    else if (at.railway !== railway || at.others !== liveOthers) setInputsChanged(projectId);
  }, [drawings.loaded, projectId, railway, liveOthers]);
  // While they calculate, one progress bar counts their steps; a railway nothing was worked out from yet waits
  // for the planner's Calculate.
  const calcBusy = useCalcBusy();
  // Calculate and Recalculate start the railway's build and timetables in the background at once, so they go
  // on when the planner leaves the tab; the tabs read the answers kept with the project.
  const startCalculation = () => {
    calculated.recalculate();
    others.recalculate();
    const prefs = drawings.doc<PreferencesDoc>("preferences");
    if (railway) calculateInBackground(railway, calendarFrom(prefs), prefs?.values);
  };
  const cancelCalculation = () => {
    cancelCalculations();
    calculated.cancel();
    others.cancel();
  };
  // A calculation that ended leaves nothing for Cancel to go back to.
  useEffect(() => {
    if (calcBusy) return;
    calculated.settle();
    others.settle();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the calculation ends
  }, [calcBusy]);
  return {
    calculated,
    others,
    calcStreetLines,
    calcPluginSaved,
    calcPreferences,
    calcPluginLineList,
    setPreferencesInTab,
    resultsStale,
    othersAdopting,
    calcBusy,
    startCalculation,
    cancelCalculation,
  };
}
