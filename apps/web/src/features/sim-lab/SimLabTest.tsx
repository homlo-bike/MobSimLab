/**
 * The Sim Lab's Test tab: one simulation that runs the whole system on the server (every simulation year, day
 * type and the whole service day) or one period of a weekday, with the optional checks, its steps in the console
 * with Pause and Stop, the project's saved simulations, and the panel of a saved simulation with its results and
 * the replay of any time of any day of the simulation years.
 */
import { useId, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import { engineErrorText } from "../../i18n/engine";
import type { FleetDoc } from "../fleet/model";
import { clock } from "../journey-planner/format";
import { buildDrawnNetwork } from "../capacity/drawn";
import { isVerdict, verdictText } from "../capacity/capacityText";
import { PERIODS } from "../capacity/loadPlans";
import type { TableFigures } from "../calendar-run/model";
import { loadDepotEngine } from "../depots/engine";
import type { DepotEngineLoader, SavedDepot } from "../depots/types";
import type { Network, RailEngineLoader } from "../railways/types";
import type { SignalCorridor } from "../signal-plan/types";
import type { SavedStreetLine } from "../street-lines/saved";
import type { JunctionSetup, StreetSetup } from "../street-setup/types";
import { SavedRunItems } from "../../shell/SavedRunItems";
import { downloadText } from "../timetables/departures";
import { STATIC_VIEWER } from "../../static/mode";
import { ConsoleLine } from "../../shell/messageConsole";
import { simulationYearsFrom } from "../../workspace/calendar";
import { type PreferencesDoc } from "../../workspace/preferences";
import { isGoing, riderSimulations, type Simulation, type SimulationsApi } from "./api";
import { CommentBadge } from "../comments/Comments";
import { useScenariosState } from "../scenarios/useScenarios";
import { type ArchiveInputs } from "./archive";
import { SimulationPanel } from "./SimulationPanel";
import { SimConsole } from "./SimConsole";
import { tagShowable, useSimLabRun } from "./useSimLabRun";

export { scenarioTag, tagShowable } from "./useSimLabRun";
import { span, STATUS_TONE } from "./simLabSteps";
import type { SavedPluginLine } from "../../kits/saved";
import type { ResultsApi } from "../../projects/results";

const CHECKS = ["max_capacity", "ridership", "street_peaks", "conflicts"] as const;
type Check = (typeof CHECKS)[number];
const CHECK_LABEL = {
  max_capacity: "simlab.check.capacity",
  ridership: "simlab.check.ridership",
  street_peaks: "simlab.check.peaks",
  conflicts: "simlab.check.conflicts",
} as const satisfies Record<Check, string>;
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
  const id = useId();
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

  // The full simulations of the scenario shown the Tables tab can read, newest first: one is chosen as the source.
  const sources = scenarios ? riderSimulations(saved, scenarios.shown) : [];
  const chosenSource = scenarios?.list.find((x) => x.id === scenarios.shown)?.source;
  // Any of them but the one the tables read; the newest only to undo a choice (else it is the one, or it saved
  // no riders and choosing it would change nothing).
  const canChoose = (runId: string) =>
    runId !== tablesRun &&
    sources.some((x) => x.id === runId) &&
    (runId !== sources[0]?.id || !!chosenSource);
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
          <p className="text-sm text-slate-600">{t("simlab.intro")}</p>
          <div className="seg" role="radiogroup" aria-label={t("sim.test")}>
            {(["full", "period"] as const).map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={scope === s}
                onClick={() => setScope(s)}
              >
                {t(s === "full" ? "simlab.full" : "simlab.period")}
              </button>
            ))}
          </div>
          {scope === "full" ? (
            <p className="text-sm">
              {t("calrun.years", { first: years.first, last: years.last })}{" "}
              {onOpenPreferences && (
                <button
                  type="button"
                  className="min-h-10 text-blue-700 underline"
                  onClick={onOpenPreferences}
                >
                  {t("calrun.change")}
                </button>
              )}
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("simlab.period")}>
              {PERIODS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  className="chip"
                  aria-checked={period === p.id}
                  onClick={() => setPeriod(p.id)}
                >
                  {t(`capacity.period.${p.id}`)}
                  <span className="text-xs font-normal text-slate-500">
                    {clock(p.from)}–{clock(p.to)}
                  </span>
                </button>
              ))}
            </div>
          )}
          <fieldset className="space-y-1">
            <legend className="sr-only">{t("simlab.run")}</legend>
            {CHECKS.map((c) => (
              <label key={c} className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={checks[c]}
                  onChange={(e) => setChecks((x) => ({ ...x, [c]: e.target.checked }))}
                />
                {t(CHECK_LABEL[c])}
              </label>
            ))}
          </fieldset>
          {api && canRun && (
            <div className="space-y-1">
              <button
                type="button"
                className="btn btn-pri min-h-11 w-full"
                disabled={!hasLines || status !== null}
                aria-describedby={hasLines ? undefined : `${id}-why`}
                onClick={() => void start()}
              >
                {t("simlab.run")}
              </button>
              {!hasLines && (
                <p id={`${id}-why`} className="text-xs text-slate-600">
                  {t("simlab.noLines")}
                </p>
              )}
            </div>
          )}
          {api && !canRun && <p className="text-sm text-slate-600">{t("calrun.viewer")}</p>}
          {drawnErrors.length > 0 && (
            <ul data-testid="drawn-errors" className="list-disc ps-5 text-sm text-red-800">
              {drawnErrors.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
          {cannotRun.length > 0 && (
            <ul data-testid="cannot-run" className="list-disc ps-5 text-sm text-amber-900">
              {cannotRun.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
          {api && (
            <section aria-labelledby={`${id}-saved`}>
              <h3 id={`${id}-saved`} className="caps">
                {t("simlab.saved")}
              </h3>
              {saved.length === 0 ? (
                <p className="text-xs text-slate-600">{t("simlab.none")}</p>
              ) : (
                <SavedRunItems
                  runs={saved}
                  viewingId={undefined}
                  tone={STATUS_TONE}
                  when={when}
                  title={(r) => (
                    <>
                      {label(r)}
                      {r.tag && (
                        <span className="bidi-name block text-xs font-normal text-slate-600">
                          {t("simlab.tag", { name: r.tag.name })}
                        </span>
                      )}
                    </>
                  )}
                  badge={(r) => <CommentBadge type="simulation-run" id={r.id} />}
                  statusText={statusText}
                  open={(r) => void openRun(r.id)}
                  after={(r) => (
                    <div className="flex flex-wrap gap-x-2">
                      <TablesSource
                        run={r}
                        shown={r.id === tablesRun}
                        choose={
                          scenarios?.editable && canChoose(r.id)
                            ? () =>
                                scenarios.setSource(scenarios.shown, r.id === sources[0]?.id ? null : r.id)
                            : null
                        }
                        name={`${label(r)} · ${r.finishedAt ? when(r.finishedAt) : ""}`}
                      />
                      {!isGoing(r) && api && !STATIC_VIEWER && (
                        <button
                          type="button"
                          className="btn mt-1 min-h-9 text-xs"
                          data-run-record={r.id}
                          aria-label={`${t("simlab.runRecord")}: ${label(r)} · ${r.finishedAt ? when(r.finishedAt) : ""}`}
                          onClick={() =>
                            void api.record(r.id).then(
                              (rec) =>
                                downloadText(
                                  `run-record-${r.id}.json`,
                                  JSON.stringify(rec, null, 2),
                                  "application/json",
                                ),
                              (e: unknown) => setError(message(e)),
                            )
                          }
                        >
                          {t("simlab.runRecord")}
                        </button>
                      )}
                    </div>
                  )}
                />
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Purpose: under a saved simulation, whether the Tables tab reads its riders, or a button that makes it the
 * source of the scenario shown (for a full simulation of that scenario with riders, when the person may change
 * the project).
 */
function TablesSource({
  run,
  shown,
  choose,
  name,
}: {
  run: Simulation;
  shown: boolean;
  choose: (() => void) | null;
  name: string;
}) {
  const { t } = useI18n();
  if (shown)
    return (
      <p className="mt-1 text-xs font-medium text-emerald-800" data-tables-source={run.id}>
        {t("simlab.shownInTables")}
      </p>
    );
  if (!choose) return null;
  return (
    <button
      type="button"
      className="btn mt-1 min-h-9 text-xs"
      aria-label={`${t("simlab.showInTables")}: ${name}`}
      onClick={choose}
    >
      {t("simlab.showInTables")}
    </button>
  );
}
