/**
 * The Sim Lab's Test tab: one simulation that runs the whole system on the server (every simulation year, day
 * type and the whole service day) or one period of a weekday, with the optional checks, its steps in the console
 * with Pause and Stop, the project's saved simulations, and the panel of a saved simulation with its results and
 * the replay of any time of any day of the simulation years.
 */
import { useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import { engineErrorText } from "../../i18n/engine";
import type { FleetDoc } from "../fleet/model";
import { buildDrawnNetwork } from "../capacity/drawn";
import { isVerdict, verdictText } from "../capacity/capacityText";
import type { TableFigures } from "../calendar-run/model";
import { loadDepotEngine } from "../depots/engine";
import type { DepotEngineLoader, SavedDepot } from "../depots/types";
import type { Network, RailEngineLoader } from "../railways/types";
import type { SignalCorridor } from "../signal-plan/types";
import type { SavedStreetLine } from "../street-lines/saved";
import type { JunctionSetup, StreetSetup } from "../street-setup/types";
import { ConsoleLine } from "../../shell/messageConsole";
import { simulationYearsFrom } from "../../workspace/calendar";
import { type PreferencesDoc } from "../../workspace/preferences";
import { type Simulation, type SimulationsApi } from "./api";
import { useScenariosState } from "../scenarios/useScenarios";
import { type ArchiveInputs } from "./archive";
import { SimulationPanel } from "./SimulationPanel";
import { SimConsole } from "./SimConsole";
import { type Check, SimLabOptions } from "./SimLabOptions";
import { SavedSimulations } from "./SavedSimulations";
import { tagShowable, useSimLabRun } from "./useSimLabRun";

export { scenarioTag, tagShowable } from "./useSimLabRun";
import { span } from "./simLabSteps";
import type { SavedPluginLine } from "../../kits/saved";
import type { ResultsApi } from "../../projects/results";

const ALL_ON: Record<Check, boolean> = {
  max_capacity: true,
  ridership: true,
  street_peaks: true,
  conflicts: true,
};
const NO_LINES: readonly SavedStreetLine[] = [];
const NO_DEPOTS: readonly SavedDepot[] = [];
const NO_SETUPS: readonly StreetSetup[] = [];
const NO_JUNCTIONS: readonly JunctionSetup[] = [];
const NO_CORRIDORS: readonly SignalCorridor[] = [];
const NO_PLUGIN_LINES: Readonly<Record<string, SavedPluginLine>> = {};

export { replayLayout } from "./MovementReplay";

const message = (e: unknown) => engineErrorText(e);

interface Props {
  api: SimulationsApi | null;
  canRun: boolean;
  /**
   * Works out what the tabs show (tables, timetables, schematic) from the scenario as drawn, when it is out of
   * date or was never worked out: Run starts it with the simulation.
   */
  onCalculate?: () => void;
  map?: MapLibreMap | null;
  railway: Network | null;
  preferences: PreferencesDoc | null;
  /** What the Tables tab has worked out (cost estimate, riders, energy), for the day figures. */
  tables: TableFigures;
  /** The currency the money is in, or null when each country's own is shown. */
  currency: string | null;
  onOpenPreferences?: () => void;
  streetLines?: readonly SavedStreetLine[];
  /** The plugin tools' lines by key (the tools that are on): the ferry lines among them run too. */
  pluginLines?: Readonly<Record<string, SavedPluginLine>>;
  depots?: readonly SavedDepot[];
  setups?: readonly StreetSetup[];
  junctions?: readonly JunctionSetup[];
  corridors?: readonly SignalCorridor[];
  buildDrawn?: typeof buildDrawnNetwork;
  loadRail?: RailEngineLoader;
  loadDepots?: DepotEngineLoader;
  today?: Date;
  pollMs?: number;
  /** The project's saved results: a finished simulation keeps its test there for the appraisal. */
  results?: ResultsApi | null;
  /** The project's Fleet: the street vehicles that get a depot home in the replay. */
  fleet?: FleetDoc | null;
  /** What the passenger loads of that test are worked out from (`archive.ts`). */
  loads?: Pick<
    ArchiveInputs,
    "ridership" | "demandRidership" | "ownBoardings" | "loadRidership" | "runStreets"
  >;
  /** Hears the saved simulations each time the list is read (the Journey view needs a full one). */
  onSaved?: (list: readonly Simulation[]) => void;
  /** The full simulation of the scenario shown whose riders the Tables tab reads; null: none. */
  tablesRun?: string | null;
}

/** Purpose: the Test tab of the Sim Lab. */
export function SimLabTest({
  api,
  canRun,
  onCalculate,
  map = null,
  railway,
  preferences,
  tables,
  currency,
  onOpenPreferences,
  streetLines = NO_LINES,
  pluginLines = NO_PLUGIN_LINES,
  depots = NO_DEPOTS,
  setups = NO_SETUPS,
  junctions = NO_JUNCTIONS,
  corridors = NO_CORRIDORS,
  buildDrawn = buildDrawnNetwork,
  loadRail,
  loadDepots = loadDepotEngine,
  today = new Date(),
  pollMs = 2000,
  results = null,
  loads,
  onSaved,
  fleet = null,
  tablesRun = null,
}: Props) {
  const { t, language } = useI18n();
  const scenarios = useScenariosState();
  const years = simulationYearsFrom(preferences, today);
  const [scope, setScope] = useState<"full" | "period">("full");
  const [period, setPeriod] = useState<string>("am");
  const [checks, setChecks] = useState(ALL_ON);
  const {
    saved,
    setSaved,
    open,
    setOpen,
    followed,
    setFollowed,
    status,
    error,
    setError,
    cannotRun,
    drawnErrors,
    hasLines,
    riders,
    took,
    act,
    start,
    openRun,
    parkingNow,
  } = useSimLabRun({
    api,
    canRun,
    onCalculate,
    railway,
    preferences,
    tables,
    currency,
    streetLines,
    pluginLines,
    depots,
    setups,
    junctions,
    corridors,
    buildDrawn,
    loadRail,
    loadDepots,
    today,
    pollMs,
    results,
    fleet,
    loads,
    onSaved,
    scenarios,
    scope,
    period,
    checks,
  });

  const when = (s: string) =>
    new Date(s).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" });
  const label = (r: Simulation) =>
    r.simulation.scope.kind === "full"
      ? `${t("simlab.full")} · ${r.plan.periods[0]?.label ?? ""}${
          r.plan.periods.length > 1 ? ` – ${r.plan.periods[r.plan.periods.length - 1]!.label}` : ""
        }`
      : `${t("simlab.period")} · ${span(r.simulation.scope)}`;
  const statusText = (r: Simulation) =>
    r.status === "paused"
      ? t("simlab.status.paused")
      : r.status === "done" && isVerdict(r.verdict)
        ? verdictText(r.verdict, t).title
        : t(`road.status.${r.status}`);

  return (
    <div className="space-y-4 px-4 py-5 md:px-5">
      <SimConsole
        sim={followed}
        canRun={canRun}
        onPause={(r) => void act(() => api!.pause(r.id))}
        onResume={(r) => void act(() => api!.resume(r.id))}
        onStop={(r) => void act(() => api!.cancel(r.id))}
      />
      <ConsoleLine kind="system" source={t("tab.simulator")} text={status} />
      <ConsoleLine kind="error" source={t("tab.simulator")} text={error} />
      {api && open ? (
        <SimulationPanel
          key={open.id}
          sim={open}
          api={api}
          canRun={canRun}
          map={map}
          title={label(open)}
          tagHidden={!!open.tag && !tagShowable(scenarios, open.tag)}
          statusText={statusText(open)}
          railway={railway}
          preferences={preferences}
          streetLines={streetLines}
          buildDrawn={buildDrawn}
          today={today}
          parking={parkingNow}
          riders={riders}
          onChanged={took}
          onError={setError}
          onClose={() => setOpen(null)}
          onRemoved={(gone) => {
            setSaved((l) => l.filter((x) => x.id !== gone));
            setFollowed((f) => (f?.id === gone ? null : f));
            setOpen(null);
          }}
        />
      ) : (
        <>
          <SimLabOptions
            api={api}
            canRun={canRun}
            scope={scope}
            setScope={setScope}
            period={period}
            setPeriod={setPeriod}
            checks={checks}
            setChecks={setChecks}
            years={years}
            onOpenPreferences={onOpenPreferences}
            hasLines={hasLines}
            status={status}
            start={start}
            drawnErrors={drawnErrors}
            cannotRun={cannotRun}
          />
          {api && (
            <SavedSimulations
              api={api}
              saved={saved}
              scenarios={scenarios}
              tablesRun={tablesRun}
              label={label}
              statusText={statusText}
              when={when}
              openRun={openRun}
              message={message}
              setError={setError}
            />
          )}
        </>
      )}
    </div>
  );
}
