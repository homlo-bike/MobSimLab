/**
 * The Sim Lab's Test tab: one simulation that runs the whole system on the server (every simulation year, day
 * type and the whole service day) or one period of a weekday, with the optional checks, its steps in the console
 * with Pause and Stop, the project's saved simulations, and the panel of a saved simulation with its results and
 * the replay of any time of any day of the simulation years.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLiveChange } from "../../collab/live";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import { engineErrorText, useEngineText } from "../../i18n/engine";
import { depotParking } from "../capacity/parking";
import type { FleetDoc } from "../fleet/model";
import { clock } from "../journey-planner/format";
import { buildDrawnNetwork } from "../capacity/drawn";
import { isVerdict, verdictText } from "../capacity/capacityText";
import { PERIODS } from "../capacity/loadPlans";
import type { CalendarPlan, TableFigures } from "../calendar-run/model";
import { useCalendarPlan } from "../calendar-run/useCalendarPlan";
import { loadDepotEngine } from "../depots/engine";
import type { DepotEngineLoader, SavedDepot } from "../depots/types";
import type { Network, RailEngineLoader } from "../railways/types";
import { analysedDepots, buildScenario } from "../road-sim/scenario";
import type { RoadScenario } from "../road-sim/types";
import type { SignalCorridor } from "../signal-plan/types";
import type { SavedStreetLine } from "../street-lines/saved";
import type { JunctionSetup, StreetSetup } from "../street-setup/types";
import { SavedRunItems } from "../../shell/SavedRunItems";
import { downloadText } from "../timetables/departures";
import { STATIC_VIEWER } from "../../static/mode";
import { ConsoleLine } from "../../shell/messageConsole";
import { useReportChecks } from "../../shell/checks";
import { simulationYearsFrom } from "../../workspace/calendar";
import { type PreferencesDoc } from "../../workspace/preferences";
import {
  isGoing,
  riderSimulations,
  type RunTag,
  type Simulation,
  type SimulationDetail,
  type SimulationSettings,
  type SimulationsApi,
} from "./api";
import { CommentBadge } from "../comments/Comments";
import type { CommentObjectType } from "../comments/api";
import { useCommentFocus } from "../comments/focus";
import { type ScenariosState, useScenariosState } from "../scenarios/useScenarios";
import {
  type ArchiveInputs,
  archiveSimulation,
  type DwellPlan,
  simulationDwellPlan,
  simulationDwells,
} from "./archive";
import { withStopDwells } from "../capacity/dwells";
import { SimulationPanel } from "./SimulationPanel";
import { SimConsole } from "./SimConsole";
import { span, STATUS_TONE } from "./simLabSteps";
import { ferryRunLines } from "./ferries";
import type { SavedPluginLine } from "../../kits/saved";
import type { ResultsApi } from "../../projects/results";

/** How often a run under way is asked for while the live connection pings each change, ms. */
const LIVE_POLL_MS = 30_000;

const H = 3600;
/** The street peaks of a full simulation, as the road simulation runs both peaks. */
const STREET_PEAKS = [
  { id: "am", from_s: 7 * H, to_s: 9 * H },
  { id: "pm", from_s: 16 * H, to_s: 18 * H },
] as const;
/** Service before a street peak, so the streets are full when it starts, s. */
const ROAD_WARMUP_S = 1800;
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
/** The comments a run's page takes up when one is chosen in the console or the bell. */
const RUN_COMMENTS: readonly CommentObjectType[] = ["simulation-run"];

export { replayLayout } from "./MovementReplay";

/** Purpose: the tag a new simulation keeps: the scenario shown under Map layers; null outside a project. */
export function scenarioTag(scenarios: ScenariosState | null): RunTag | null {
  const s = scenarios?.list.find((x) => x.id === scenarios.shown);
  return s ? { id: s.id, name: s.name } : null;
}

/**
 * Purpose: whether the map can show a run's scenario: the run has a tag and its scenario is still in the
 * project's list and not archived. Runs from before tags (no tag) have nothing to show.
 */
export function tagShowable(scenarios: ScenariosState | null, tag: RunTag | null | undefined): boolean {
  return !!tag && !!scenarios?.list.some((x) => x.id === tag.id && !x.archived);
}
const message = (e: unknown) => engineErrorText(e);

/** Purpose: the plan without passengers, for a simulation without the ridership estimates. */
function withoutPassengers(plan: CalendarPlan): CalendarPlan {
  const day_types = Object.fromEntries(
    Object.entries(plan.day_types).map(([dt, d]) => [
      dt,
      { ...d, per_day: { ...d.per_day, passengers: null } },
    ]),
  ) as CalendarPlan["day_types"];
  return { ...plan, day_types };
}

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
  const prefs = preferences?.values;
  const years = simulationYearsFrom(preferences, today);
  const [scope, setScope] = useState<"full" | "period">("full");
  const [period, setPeriod] = useState<string>("am");
  const [checks, setChecks] = useState(ALL_ON);
  const [saved, setSaved] = useState<Simulation[]>([]);
  // Whether the list was read yet: an empty list before then says nothing.
  const [listed, setListed] = useState(false);
  useEffect(() => {
    if (listed) onSaved?.(saved);
  }, [listed, saved, onSaved]);
  const [open, setOpen] = useState<SimulationDetail | null>(null);
  // The simulation started or followed in this page, for its steps in the console.
  const [followed, setFollowed] = useState<SimulationDetail | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cannotRun, setCannotRun] = useState<string[]>([]);
  // The drawing's errors when it refused to run: listed here and put in the Checks list, which has the railway's
  // only once the railway tool has run in the page (it said "0 errors" while this refused, SIM-1).
  const [drawnErrors, setDrawnErrors] = useState<string[]>([]);
  const reportChecks = useReportChecks();
  const engineText = useEngineText();
  const iso = today.toISOString().slice(0, 10);
  const plan = useCalendarPlan({
    railway,
    preferences,
    tables,
    currency,
    streetLines,
    today,
    mode: "years",
    date: iso,
    from: iso,
    to: iso,
    loadRail,
  });
  const ferries = useMemo(() => ferryRunLines(pluginLines, prefs), [pluginLines, prefs]);
  const hasLines = (railway?.lines?.length ?? 0) > 0 || streetLines.length > 0 || ferries.length > 0;

  useEffect(() => {
    if (!api) return;
    let live = true;
    void api.list().then(
      (l) => {
        if (!live) return;
        setSaved(l);
        setListed(true);
        // A simulation still going when the page opens shows its steps in the console again.
        const going = l.find((r) => r.status === "queued" || r.status === "running");
        if (going) void api.get(going.id).then((r) => live && setFollowed((f) => f ?? r));
      },
      (e: unknown) => live && setError(message(e)),
    );
    return () => {
      live = false;
    };
  }, [api]);

  // What the passenger loads are worked out from: the ridership estimate, the demand run and own boardings.
  const riders: ArchiveInputs = {
    railway,
    streetLines,
    prefs,
    ridership: loads?.ridership ?? null,
    demandRidership: loads?.demandRidership ?? null,
    ownBoardings: loads?.ownBoardings,
    ...(loads?.loadRidership ? { loadRidership: loads.loadRidership } : {}),
    ...(loads?.runStreets ? { runStreets: loads.runStreets } : {}),
  };

  // A simulation seen finishing in this page, with the ridership estimates on, keeps its test for the appraisal's
  // crowding and reliability benefits, as the system test did (#304).
  const archived = useRef<string | null>(null);
  const seenGoing = useRef<string | null>(null);
  if (followed && isGoing(followed)) seenGoing.current = followed.id;
  useEffect(() => {
    const f = followed;
    if (!f || f.status !== "done" || !results || !canRun || !f.simulation.checks.ridership) return;
    if (seenGoing.current !== f.id || archived.current === f.id) return;
    archived.current = f.id;
    void archiveSimulation(
      f,
      {
        railway,
        streetLines,
        prefs,
        ridership: loads?.ridership ?? null,
        demandRidership: loads?.demandRidership ?? null,
        ownBoardings: loads?.ownBoardings,
        loadRidership: loads?.loadRidership,
        runStreets: loads?.runStreets,
      },
      results,
    ).catch(() => undefined);
  }, [followed, results, canRun, railway, streetLines, prefs, loads]);

  // Runs that go on by themselves are followed; a paused one waits for Resume.
  const moving = (r: { status: string } | null) => r?.status === "queued" || r?.status === "running";
  const followedId = moving(followed) ? followed!.id : null;
  const openId = moving(open) ? open!.id : null;
  const listMoving = saved.some(moving);
  // Runs change on the server (simulation.run): the live connection pings each change.
  const change = useLiveChange("runs");
  const seenPings = useRef(change.pings);
  useEffect(() => {
    if (!api || (!followedId && !openId && !listMoving)) return;
    let live = true;
    const read = () => {
      void api.list().then(
        (l) => live && setSaved(l),
        () => undefined,
      );
      for (const id of new Set([followedId, openId])) {
        if (!id) continue;
        void api.get(id).then(
          (r) => {
            if (!live) return;
            setFollowed((f) => (f?.id === r.id ? r : f));
            setOpen((o) => (o?.id === r.id ? r : o));
          },
          () => undefined,
        );
      }
    };
    // A ping of the live connection reads at once; while it is up the timer is only a slow fallback.
    if (seenPings.current !== change.pings) {
      seenPings.current = change.pings;
      read();
    }
    const timer = setInterval(read, change.up ? LIVE_POLL_MS : pollMs);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [api, followedId, openId, listMoving, pollMs, change.pings, change.up]);

  /** Purpose: put a simulation the server gave back in the list, the panel and the console. */
  const took = (r: SimulationDetail) => {
    setSaved((l) => [r, ...l.filter((x) => x.id !== r.id)]);
    setOpen((o) => (o?.id === r.id ? r : o));
    setFollowed((f) => (f?.id === r.id || isGoing(r) ? r : f));
  };
  const act = async (f: () => Promise<SimulationDetail>) => {
    setError(null);
    try {
      took(await f());
    } catch (e) {
      setError(message(e));
    }
  };

  const periodWindow = () => {
    const p = PERIODS.find((x) => x.id === period) ?? PERIODS[0];
    return { from_s: p.from, to_s: p.to };
  };

  /** Purpose: the street lines of the street peaks, or null without street lines or the check. */
  const roadScenario = async (
    railTopology?: string | null,
    railLines?: string | null,
  ): Promise<RoadScenario | null> => {
    if (!checks.street_peaks || !streetLines.length) return null;
    const w = scope === "full" ? STREET_PEAKS[0] : periodWindow();
    const second = scope === "full" ? { from: STREET_PEAKS[1].from_s, to: STREET_PEAKS[1].to_s } : undefined;
    const engine = await analysedDepots(await loadDepots(), depots, streetLines, prefs);
    const built = buildScenario({
      lines: streetLines,
      depots,
      setups,
      junctions,
      corridors,
      prefs,
      choices: preferences?.choices,
      conflicts: checks.conflicts,
      from: w.from_s,
      to: w.to_s,
      warmup: ROAD_WARMUP_S,
      ...(second ? { second } : {}),
      engine,
      railTopology,
      railLines,
      // The simulation sends the railway once: its street peaks' trams use it, with its dwells.
      tramsFromRail: true,
    });
    return built.scenario.lines.length ? built.scenario : null;
  };

  const start = async () => {
    if (!api || !hasLines) return;
    // Run first works out what the tabs show from the scenario as drawn (the tables, timetables and schematic),
    // so the values there are of the scenario the run is of.
    onCalculate?.();
    setError(null);
    setCannotRun([]);
    setDrawnErrors([]);
    try {
      const input = await plan.prepare(buildDrawn, () => setStatus(t("calrun.building")));
      if ("errors" in input) {
        setError(t("capacity.drawn.errors"));
        const texts = input.errors.map((i) => engineText(i));
        setDrawnErrors(texts);
        // Without their design rule: the project's check settings must not hide or soften an error that stops the
        // build, or Checks would again say "0 errors" while the run refuses.
        reportChecks(
          "rail",
          t("checks.railway"),
          texts.map((text) => ({ severity: "error" as const, text })),
        );
        return;
      }
      // Built without errors: errors reported by an earlier run, or left from the railway tool, are gone.
      if (input.railBuilt) reportChecks("rail", t("checks.railway"), []);
      setCannotRun(input.cannotRun);
      let dwellPlan: DwellPlan | null = null;
      // With the ridership estimates on, the drawn trains stand longer where many people board and alight, as in
      // the system test: worked out for the period run, or the morning peak of a full simulation.
      if (checks.ridership && input.network) {
        setStatus(t("capacity.loads.estimating"));
        const w = scope === "full" ? { from_s: PERIODS[0].from, to_s: PERIODS[0].to } : periodWindow();
        const dwells = await simulationDwells(riders, w).catch(() => ({}));
        input.network = { ...input.network, lines: withStopDwells(input.network.lines, dwells) };
        // The server works them out again from the simulation's own riders once its Ridership step has run.
        dwellPlan = await simulationDwellPlan(riders, w).catch(() => null);
      }
      // The trains close the streets at the railway's level crossings in the road run too, and its trams run
      // among the cars where the track runs along a street.
      const scenario = await roadScenario(input.topology, input.network?.lines ?? null);
      setStatus(t("calrun.sending"));
      const settings: SimulationSettings = {
        scope: scope === "full" ? { kind: "full" } : { kind: "period", ...periodWindow() },
        checks,
        periods: PERIODS.map((p) => ({ id: p.id, from_s: p.from, to_s: p.to })),
        street_peaks: scope === "full" ? STREET_PEAKS.map((p) => ({ ...p })) : [],
        road: { warmup_s: ROAD_WARMUP_S, seed: 1 },
        ...(ferries.length ? { ferries } : {}),
      };
      const r = await api.start({
        network: input.network,
        params: input.params as Record<string, unknown>,
        plan: checks.ridership ? input.plan : withoutPassengers(input.plan),
        simulation: settings,
        scenario,
        tag: scenarioTag(scenarios),
        ...(dwellPlan ? { dwellPlan } : {}),
      });
      // A new full simulation with riders is what the tables follow once it is done: an older one chosen as the
      // scenario's source no longer stands.
      const shownDef = scenarios?.list.find((x) => x.id === scenarios.shown);
      if (settings.scope.kind === "full" && checks.ridership && shownDef?.source)
        scenarios?.setSource(shownDef.id, null);
      setFollowed(r);
      took(r);
    } catch (e) {
      setError(message(e));
    } finally {
      setStatus(null);
    }
  };

  // Replaying a run shows its scenario on the map: the scenario layer switches to the run's tag when the run opens.
  const scenariosRef = useRef(scenarios);
  scenariosRef.current = scenarios;
  const openRun = useCallback(
    (runId: string) =>
      api?.get(runId).then(
        (x) => {
          setOpen(x);
          const sc = scenariosRef.current;
          if (sc && x.tag && tagShowable(sc, x.tag)) sc.choose(x.tag.id);
        },
        (e: unknown) => setError(message(e)),
      ),
    [api],
  );
  // A run's comment chosen in the console or the bell opens the run.
  const { focus: commentFocus, done: commentDone } = useCommentFocus(RUN_COMMENTS);
  useEffect(() => {
    if (!commentFocus || !api) return;
    const n = commentFocus.n;
    void Promise.resolve(openRun(commentFocus.id)).finally(() => commentDone(n));
  }, [commentFocus, api, openRun, commentDone]);

  /** Purpose: the depot slot of each street line vehicle; none when the depot engine cannot load. */
  const parkingNow = async () => {
    if (!depots.some((d) => d.layout?.lanes.length)) return undefined;
    try {
      return await depotParking(depots, streetLines, fleet, prefs, await loadDepots());
    } catch {
      return undefined;
    }
  };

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
