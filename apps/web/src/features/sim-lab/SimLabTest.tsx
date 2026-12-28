/**
 * The Sim Lab's Test tab: one simulation that runs the whole system on the server (every simulation year, day
 * type and the whole service day) or one period of a weekday, with the optional checks, its steps in the console
 * with Pause and Stop, the project's saved simulations, and the panel of a saved simulation with its results and
 * the replay of any time of any day of the simulation years.
 */
import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLiveChange } from "../../collab/live";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import { type EngineMsg, engineErrorText, useEngineText } from "../../i18n/engine";
import { ReplayChecks } from "../capacity/ReplayChecks";
import { useSetSimulationFindings } from "../capacity/simulationFindings";
import {
  makeReplayOnServer,
  NoReplayServer,
  type ReplayMaker,
  streetHeights,
} from "../capacity/replayClient";
import type { ReplayProblem } from "../capacity/replayFixes";
import { pickStreetParams } from "../capacity/loadPlans";
import { projectRunSettings } from "../capacity/projectSettings";
import { circuit, type StreetRunParams } from "../capacity/streetRun";
import { depotParking } from "../capacity/parking";
import { lineVehicleCount, type Parking } from "../capacity/systemReplay";
import type { FleetDoc } from "../fleet/model";
import { ownVehicles } from "../fleet/registry";
import { fetchTerrainHeights, type HeightsFetcher } from "../railways/terrainTiles";
import { paramNumber, sameNameStationM } from "../../workspace/preferences";
import { clock } from "../journey-planner/format";
import { buildDrawnNetwork } from "../capacity/drawn";
import { RunResults } from "../capacity/CapacityResults";
import { isVerdict, verdictText } from "../capacity/capacityText";
import { PERIODS } from "../capacity/loadPlans";
import { STREET_RUN_DEFAULTS } from "../capacity/streetRun";
import type { RailReplay } from "../capacity/types";
import { RunView as CalendarResults } from "../calendar-run/CalendarResults";
import type { CalendarPlan, TableFigures } from "../calendar-run/model";
import { useCalendarPlan } from "../calendar-run/useCalendarPlan";
import { loadDepotEngine } from "../depots/engine";
import type { DepotEngineLoader, SavedDepot } from "../depots/types";
import type { Network, RailEngineLoader } from "../railways/types";
import { ReplayPlayer } from "../road-sim/ReplayPlayer";
import { ReplayRiders } from "../road-sim/replayRiders";
import { forDayType, useReplayRidersSource } from "./replayRidersSource";
import { ParquetDownload, Results as RoadResults } from "../road-sim/RoadResults";
import { analysedDepots, buildScenario } from "../road-sim/scenario";
import type { Replay, RoadScenario } from "../road-sim/types";
import type { SignalCorridor } from "../signal-plan/types";
import { type SavedStreetLine, streetLineColor } from "../street-lines/saved";
import type { JunctionSetup, StreetSetup } from "../street-setup/types";
import { RUN_STATUS_TONE, SavedRunItems } from "../../shell/SavedRunItems";
import { downloadText } from "../timetables/departures";
import { STATIC_VIEWER } from "../../static/mode";
import { CloseIcon, StopIcon, SyncIcon, TrashIcon } from "../../shell/icons";
import { ConsoleLine, ConsoleNotice, useMessageConsole } from "../../shell/messageConsole";
import { useReportChecks } from "../../shell/checks";
import { useDayTypeLabel } from "../../workspace/dayTypeLabel";
import {
  calendarFrom,
  type DayTypeId,
  dayTypeOf,
  holidaysFor,
  serviceDayFor,
  simulationYearsFrom,
} from "../../workspace/calendar";
import { type PreferencesDoc, vehicleVisualsFrom } from "../../workspace/preferences";
import {
  isGoing,
  riderSimulations,
  type SimProgress,
  type SimRidership,
  type SimStep,
  type RunTag,
  type Simulation,
  type SimulationDetail,
  type SimulationSettings,
  type SimulationsApi,
} from "./api";
import { CommentBadge, ObjectComments } from "../comments/Comments";
import type { CommentObjectType } from "../comments/api";
import { useCommentFocus } from "../comments/focus";
import { type ScenariosState, useScenariosState } from "../scenarios/useScenarios";
import {
  type ArchiveInputs,
  archiveSimulation,
  type DwellPlan,
  simulationDwellPlan,
  simulationDwells,
  simulationLoads,
} from "./archive";
import { withStopDwells } from "../capacity/dwells";
import type { LineLoad } from "../capacity/loads";
import { PeriodAdvice } from "./PeriodAdvice";
import { FerryResults } from "./FerryResults";
import { ferryRunLines } from "./ferries";
import type { SavedPluginLine } from "../../kits/saved";
import type { ResultsApi } from "../../projects/results";

/** How often a run under way is asked for while the live connection pings each change, ms. */
const LIVE_POLL_MS = 30_000;

/** No passenger loads (one object, so the results do not draw anew). */
const NO_LOADS: Record<string, LineLoad> = {};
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
const STATUS_TONE: Record<string, string> = {
  ...RUN_STATUS_TONE,
  paused: "bg-amber-50 text-amber-900 border-amber-200",
};
const NO_LINES: readonly SavedStreetLine[] = [];
const NO_DEPOTS: readonly SavedDepot[] = [];
const NO_SETUPS: readonly StreetSetup[] = [];
const NO_JUNCTIONS: readonly JunctionSetup[] = [];
const NO_CORRIDORS: readonly SignalCorridor[] = [];
const NO_PLUGIN_LINES: Readonly<Record<string, SavedPluginLine>> = {};
/** The comments a run's page takes up when one is chosen in the console or the bell. */
const RUN_COMMENTS: readonly CommentObjectType[] = ["simulation-run"];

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
const span = (w: { from_s: number; to_s: number }) => `${clock(w.from_s)}–${clock(w.to_s)}`;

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

/** Purpose: the name of a step, as the console shows it. */
function useStepName() {
  const { t } = useI18n();
  const dayLabel = useDayTypeLabel();
  const windowLabel = (id: string | undefined, w: { from_s?: number; to_s?: number }) =>
    id && id !== "test" && PERIODS.some((p) => p.id === id)
      ? t(`capacity.period.${id as (typeof PERIODS)[number]["id"]}`)
      : span({ from_s: w.from_s ?? 0, to_s: w.to_s ?? 0 });
  return (step: SimStep) =>
    step.kind === "ridership"
      ? t("simlab.step.ridership")
      : step.kind === "calendar"
        ? t("simlab.step.calendar")
        : step.kind === "movement"
          ? t("simlab.step.movement", { day: dayLabel((step.day_type ?? "weekday") as DayTypeId) })
          : step.kind === "capacity"
            ? t("simlab.step.capacity", { period: windowLabel(step.period, step) })
            : step.kind === "ferry"
              ? t("simlab.step.ferry", { period: windowLabel(step.period, step) })
              : t("simlab.step.road", { peak: windowLabel(step.peak, step) });
}

/** Purpose: what the Ridership step found, in one line: the day's trips and how many go by public transport. */
function RidershipLine({ found }: { found: SimRidership }) {
  const { t, language } = useI18n();
  const n = (v: number) => new Intl.NumberFormat(language, { maximumFractionDigits: 0 }).format(v);
  return (
    <p className="text-sm">
      <span className="font-semibold">{t("simlab.step.ridership")}</span>{" "}
      {t(found.quick ? "simlab.ridership.quick" : "simlab.ridership.full", {
        trips: n(found.totals.trips),
        transit: n(found.totals.by_mode.transit ?? 0),
        zones: n(found.zones_count),
      })}
    </p>
  );
}

/**
 * Purpose: whether a simulation can go on with Resume: it is paused, or it failed in a step and kept the steps
 * done before it (the step runs again, for instance once the problem is fixed).
 */
function resumes(sim: SimulationDetail): boolean {
  return sim.status === "paused" || (sim.status === "failed" && Boolean(sim.result?.failed_step));
}

/**
 * Purpose: the steps of the simulation followed in this page, in the console: the step it is on with Pause
 * (Resume while paused) and Stop, then whether it is complete, paused or stopped. Without the console (App
 * settings) the same line and buttons show in the panel.
 */
function SimConsole({
  sim,
  canRun,
  onPause,
  onResume,
  onStop,
}: {
  sim: SimulationDetail | null;
  canRun: boolean;
  onPause: (r: SimulationDetail) => void;
  onResume: (r: SimulationDetail) => void;
  onStop: (r: SimulationDetail) => void;
}) {
  const { t } = useI18n();
  const { on } = useMessageConsole();
  const stepName = useStepName();
  if (!sim) return null;
  const p: SimProgress | null = sim.progress;
  const step = p ? sim.result?.steps.find((s) => s.key === p.key) : undefined;
  const going = sim.status === "queued" || sim.status === "running";
  const resumable = resumes(sim);
  const text =
    going && p && step
      ? t("simlab.step", { n: p.n, total: p.total, step: stepName(step) })
      : going
        ? t("road.status.queued")
        : sim.status === "paused"
          ? t("simlab.paused")
          : sim.status === "done"
            ? t("simlab.done")
            : sim.status === "cancelled"
              ? t("simlab.stopped")
              : sim.error
                ? t("road.failed", { error: sim.error })
                : null;
  if (!text) return null;
  // A failed simulation is already settled: it can go on, but there is nothing to stop.
  const actions =
    canRun && (going || resumable)
      ? [
          going
            ? { label: t("simlab.pause"), run: () => onPause(sim) }
            : { label: t("simlab.resume"), run: () => onResume(sim), primary: true },
          ...(sim.status === "failed" ? [] : [{ label: t("road.stop"), run: () => onStop(sim) }]),
        ]
      : [];
  const kind = sim.status === "failed" ? "error" : "system";
  if (on)
    return (
      <ConsoleNotice
        id={`simlab-${sim.id}`}
        kind={kind}
        source={t("tab.simulator")}
        text={text}
        actions={actions}
      />
    );
  if (!going && !resumable) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
      <span role="status">{text}</span>
      <span className="flex gap-2">
        {actions.map((a) => (
          <button
            key={a.label}
            type="button"
            className={`btn min-h-11 ${a.primary ? "btn-pri" : ""}`}
            onClick={a.run}
          >
            {a.label}
          </button>
        ))}
      </span>
    </div>
  );
}

/**
 * Purpose: a saved simulation in place of the Test tab's options: its status with Stop, Run again, Delete and
 * Close, its results (the day figures, each period's capacity and each street peak), and the replay of a time
 * of a day of the simulation years.
 */
function SimulationPanel({
  sim,
  api,
  canRun,
  map,
  title,
  tagHidden,
  statusText,
  railway,
  preferences,
  streetLines,
  buildDrawn,
  today,
  parking,
  riders,
  onChanged,
  onError,
  onClose,
  onRemoved,
}: {
  sim: SimulationDetail;
  api: SimulationsApi;
  canRun: boolean;
  map: MapLibreMap | null;
  title: string;
  /** The run has a tag whose scenario was archived or deleted, so the map could not switch to it. */
  tagHidden: boolean;
  statusText: string;
  railway: Network | null;
  preferences: PreferencesDoc | null;
  streetLines: readonly SavedStreetLine[];
  buildDrawn: typeof buildDrawnNetwork;
  today: Date;
  parking: () => Promise<((line: number, vehicle: number) => Parking | null) | undefined>;
  /** What the passenger loads of a simulation run with the ridership estimates are worked out from. */
  riders: ArchiveInputs;
  onChanged: (r: SimulationDetail) => void;
  onError: (e: string | null) => void;
  onClose: () => void;
  onRemoved: (id: string) => void;
}) {
  const { t } = useI18n();
  // The passenger loads of each capacity period, for a simulation run with the ridership estimates: the server
  // runs the trains, and the loads are worked out here from the same estimate, as the system test did.
  const [periodLoads, setPeriodLoads] = useState<Record<string, Record<string, LineLoad>>>({});
  const ridersRef = useRef(riders);
  ridersRef.current = riders;
  const withRiders = sim.simulation.checks.ridership;
  const capacity = sim.result?.capacity;
  const steps = sim.result?.steps;
  useEffect(() => {
    if (!withRiders || !capacity) return;
    let live = true;
    void (async () => {
      const out: Record<string, Record<string, LineLoad>> = {};
      for (const [key, cap] of Object.entries(capacity)) {
        const step = steps?.find((x) => x.key === `capacity:${key}`);
        if (!cap.run || step?.from_s === undefined || step.to_s === undefined) continue;
        const w = { from_s: step.from_s, to_s: step.to_s };
        const found = await simulationLoads(
          ridersRef.current,
          cap.lines.map((l) => l.info),
          w,
        ).catch(() => null);
        if (found && Object.values(found).some((l) => l.daily > 0)) out[key] = found;
      }
      if (live) setPeriodLoads(out);
    })();
    return () => {
      live = false;
    };
    // Worked out again once what the loads come from has loaded: a run opened before the project's timetable,
    // estimate or demand run arrived would otherwise keep no loads (retest of 15 Dec).
  }, [
    withRiders,
    capacity,
    steps,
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
  // The period whose crowding shows on the map: the first with loads, until the user picks another or none.
  const [crowdKey, setCrowdKey] = useState<string | null | undefined>(undefined);
  // The riders on board and the stations' passengers in the replays' pop-ups, worked out as the loads above are.
  const replayRiders = useReplayRidersSource(sim, riders, preferences);
  const shownCrowd = crowdKey === undefined ? (Object.keys(periodLoads)[0] ?? null) : crowdKey;
  // One loader per street peak, so the player does not load the replay again each time the page draws (O30).
  const loaders = useRef(new Map<string, () => Promise<Replay>>());
  const peakLoader = (peak: string) => {
    const key = `${sim.id}:${peak}`;
    let f = loaders.current.get(key);
    if (!f) {
      f = () => api.part<Replay>(sim.id, `road-${peak}`);
      loaders.current.set(key, f);
    }
    return f;
  };
  const id = useId();
  const stepName = useStepName();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const going = isGoing(sim);
  const r = sim.result;
  const act = async (f: () => Promise<SimulationDetail | void>, after?: () => void) => {
    onError(null);
    try {
      const x = await f();
      if (x) onChanged(x);
      after?.();
    } catch (e) {
      onError(message(e));
    }
  };
  const stepOf = (key: string) => r?.steps.find((s) => s.key === key);
  return (
    <section aria-labelledby={`${id}-title`} className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="text-base font-semibold">
            {title}
          </h2>
          {sim.tag && (
            <p className="bidi-name text-sm text-slate-700">{t("simlab.tag", { name: sim.tag.name })}</p>
          )}
          <span className={`tag mt-1 border ${STATUS_TONE[sim.status] ?? ""}`}>{statusText}</span>
        </div>
        <span className="flex shrink-0 gap-1">
          {canRun && going && !sim.cancelRequested && (
            <button
              type="button"
              className="icon-btn"
              aria-label={t("road.stop")}
              onClick={() => void act(() => api.cancel(sim.id))}
            >
              <StopIcon />
            </button>
          )}
          {canRun && (
            <button
              type="button"
              className="icon-btn"
              aria-label={t("road.again")}
              aria-disabled={going || undefined}
              data-hover-label={going ? `${t("road.again")}: ${t("simlab.stopFirst")}` : undefined}
              onClick={() => !going && void act(() => api.rerun(sim.id))}
            >
              <SyncIcon />
            </button>
          )}
          {canRun && (
            <button
              type="button"
              className="icon-btn"
              aria-label={t("road.delete")}
              onClick={() => setConfirmDelete(true)}
            >
              <TrashIcon />
            </button>
          )}
          <button type="button" className="icon-btn" aria-label={t("road.close")} onClick={onClose}>
            <CloseIcon />
          </button>
        </span>
      </div>
      {confirmDelete && (
        <div
          role="alertdialog"
          aria-label={t("road.confirmDelete")}
          className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
        >
          <span>{t("road.confirmDelete")}</span>
          <span className="flex gap-2">
            <button type="button" className="btn" onClick={() => setConfirmDelete(false)}>
              {t("common.cancel")}
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() =>
                void act(
                  () => api.remove(sim.id),
                  () => onRemoved(sim.id),
                )
              }
            >
              {t("road.delete")}
            </button>
          </span>
        </div>
      )}
      {sim.tag && tagHidden && (
        <p role="status" className="bidi-name text-sm text-amber-900">
          {t("simlab.tagHidden", { name: sim.tag.name })}
        </p>
      )}
      {resumes(sim) && canRun && (
        <button
          type="button"
          className="btn btn-pri min-h-11 w-full"
          onClick={() => void act(() => api.resume(sim.id))}
        >
          {t("simlab.resume")}
        </button>
      )}
      {going && sim.progress && stepOf(sim.progress.key) && (
        <p role="status" className="text-sm text-slate-600">
          {t("simlab.step", {
            n: sim.progress.n,
            total: sim.progress.total,
            step: stepName(stepOf(sim.progress.key)!),
          })}
        </p>
      )}
      {sim.status === "failed" && sim.error && (
        <p role="alert" className="text-sm text-red-800">
          {t("road.failed", { error: sim.error })}
        </p>
      )}
      {sim.status === "paused" && sim.error && (
        <p role="status" className="text-sm text-amber-900">
          {sim.error}
        </p>
      )}
      {sim.status !== "failed" && r?.verdict && isVerdict(r.verdict) && (
        <p className="text-sm">
          <span className="font-semibold">{verdictText(r.verdict, t).title}</span>{" "}
          {verdictText(r.verdict, t).text}
        </p>
      )}
      {r?.ridership && <RidershipLine found={r.ridership} />}
      {r?.ridership_note && (
        <p className="text-sm text-slate-600">{t("simlab.ridership.note", { note: r.ridership_note })}</p>
      )}
      {r?.parts.some((p) => p.startsWith("movement-")) && (
        <ReplayRiders.Provider value={replayRiders}>
          <MovementReplay
            sim={sim}
            api={api}
            map={map}
            railway={railway}
            preferences={preferences}
            streetLines={streetLines}
            buildDrawn={buildDrawn}
            today={today}
            parking={parking}
          />
        </ReplayRiders.Provider>
      )}
      {r?.calendar && (
        <CalendarResults
          run={{ status: "done", error: null, progress: null, result: r.calendar, plan: sim.plan }}
        />
      )}
      {Object.entries(r?.capacity ?? {}).map(([key, cap]) =>
        cap.run ? (
          <section key={key} className="space-y-2">
            <h3 className="caps">
              {stepName(stepOf(`capacity:${key}`) ?? { key, kind: "capacity", period: key })}
            </h3>
            <PeriodAdvice
              run={cap.run}
              lines={cap.lines}
              loads={periodLoads[key] ?? NO_LOADS}
              railway={railway}
              streetLines={streetLines}
              map={map}
              crowdOnMap={shownCrowd === key}
              setCrowdOnMap={(on) => setCrowdKey(on ? key : null)}
            />
            <RunResults
              run={cap.run}
              lines={cap.lines}
              notes={cap.notes}
              loads={periodLoads[key] ?? NO_LOADS}
            />
          </section>
        ) : null,
      )}
      {Object.entries(r?.road ?? {}).map(([peak, found]) => (
        <section key={peak} className="space-y-2">
          <h3 className="caps">{stepName(stepOf(`road:${peak}`) ?? { key: peak, kind: "road", peak })}</h3>
          <RoadResults result={found} prefs={preferences?.values} map={map} />
          {sim.status === "done" && (
            <ParquetDownload
              result={found}
              loadReplay={() => api.part<Replay>(sim.id, `road-${peak}`)}
              name={`simulation-${peak}`}
            />
          )}
          {r?.parts.includes(`road-${peak}`) && (
            <ReplayRiders.Provider value={replayRiders}>
              <ReplayPlayer
                load={peakLoader(peak)}
                map={map}
                visuals={vehicleVisualsFrom({ values: {}, visuals: preferences?.visuals })}
                title={t("simlab.replay")}
              />
            </ReplayRiders.Provider>
          )}
        </section>
      ))}
      {Object.entries(r?.ferry ?? {}).map(([key, found]) => (
        <section key={`ferry-${key}`} className="space-y-2">
          <h3 className="caps">{stepName(stepOf(`ferry:${key}`) ?? { key, kind: "ferry", period: key })}</h3>
          <FerryResults result={found} />
        </section>
      ))}
      <ObjectComments type="simulation-run" id={sim.id} />
    </section>
  );
}

/** Purpose: the depot slot of each street line vehicle the replay needs, as the replay engine takes them. */
async function slotsOf(
  streets: readonly { line: SavedStreetLine; index: number }[],
  p: StreetRunParams,
  parking: (() => Promise<((line: number, vehicle: number) => Parking | null) | undefined>) | undefined,
): Promise<[number, number, Parking][]> {
  const at = await parking?.();
  const slots: [number, number, Parking][] = [];
  if (at)
    for (const { line, index } of streets)
      for (let v = 0; v < lineVehicleCount(line, p); v++) {
        const slot = at(index, v);
        if (slot) slots.push([index, v, slot]);
      }
  return slots;
}

/**
 * Purpose: the replay of the rail movement saved with a simulation, at a time of a day of the simulation years:
 * a day shows the movement of its day type, with the street lines as timetabled.
 */
/**
 * Purpose: the track layout a simulation's replay draws its trains on. The layout saved with the run is the
 * railway the trains moved on and needs no build; a run without one (or a server that cannot send it) builds the
 * drawing in the page as before. Null when the drawing has no railway to build.
 */
export async function replayLayout(
  api: Pick<SimulationsApi, "topology">,
  id: string,
  build: () => ReturnType<typeof buildDrawnNetwork>,
): Promise<string | null> {
  const saved = await api.topology(id).catch(() => null);
  if (saved !== null) return saved;
  const built = await build();
  return typeof built === "string" ? null : built.topology;
}

function MovementReplay({
  sim,
  api,
  map,
  railway,
  preferences,
  streetLines,
  buildDrawn,
  today,
  makeReplay = makeReplayOnServer,
  fetchHeights = fetchTerrainHeights,
  parking,
}: {
  sim: SimulationDetail;
  api: SimulationsApi;
  map: MapLibreMap | null;
  railway: Network | null;
  preferences: PreferencesDoc | null;
  streetLines: readonly SavedStreetLine[];
  buildDrawn: typeof buildDrawnNetwork;
  today: Date;
  /** Makes the replay on the server's replay engine; tests inject a stand-in. */
  makeReplay?: ReplayMaker;
  fetchHeights?: HeightsFetcher;
  /** Where each street line vehicle parks in its depot, when the project has laid out depots. */
  parking?: () => Promise<((line: number, vehicle: number) => Parking | null) | undefined>;
}) {
  const { t } = useI18n();
  const tx = useEngineText();
  const id = useId();
  const cal = calendarFrom(preferences);
  const years = simulationYearsFrom(preferences, today);
  const test = sim.simulation.scope.kind === "period";
  const [day, setDay] = useState(`${years.first}-01-15`);
  const [time, setTime] = useState(() =>
    clock(sim.simulation.scope.kind === "period" ? sim.simulation.scope.from_s : 8 * H),
  );
  const parts = sim.result?.parts ?? [];
  // The day type of the chosen day, and the movement saved for it (a day type that never runs has none).
  const dayType = useMemo(() => {
    if (test) return "test";
    const year = Number(day.slice(0, 4));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(year)) return null;
    return dayTypeOf(day, cal, holidaysFor(cal, year));
  }, [test, day, cal]);
  const part = dayType && parts.includes(`movement-${dayType}`) ? `movement-${dayType}` : null;
  // The replay's riders are the day type's share of a weekday's.
  const allRiders = useContext(ReplayRiders);
  const dayRiders = useMemo(
    () => forDayType(allRiders, dayType, preferences),
    [allRiders, dayType, preferences],
  );
  const [hh, mm] = time.split(":").map(Number);
  const at = Number.isFinite(hh) && Number.isFinite(mm) ? hh! * H + mm! * 60 : undefined;
  const visuals = useMemo(
    () => vehicleVisualsFrom({ values: {}, visuals: preferences?.visuals }),
    [preferences],
  );
  // What the server's checks found in the replay shown (replayFixes.ts), and why the trains stop early, if they do.
  const [problems, setProblems] = useState<ReplayProblem[]>([]);
  const [stopped, setStopped] = useState<{ text: string; msg?: EngineMsg | null } | null>(null);
  // The same findings for the plan: the lines and timetables they come from show them too.
  const setFindings = useSetSimulationFindings();
  const loadNow = async (): Promise<Replay | null> => {
    if (!part) return null;
    const [rail, topology] = await Promise.all([
      api.part<RailReplay>(sim.id, part),
      replayLayout(api, sim.id, () => buildDrawn(railway, undefined, undefined, preferences?.values, cal)),
    ]);
    const colors = Object.fromEntries((railway?.lines ?? []).map((l) => [l.id, l.color]));
    const w =
      sim.simulation.scope.kind === "period"
        ? sim.simulation.scope
        : (() => {
            const d = serviceDayFor(cal, dayType as Exclude<typeof dayType, "test" | null>);
            return { from_s: d.firstS, to_s: d.lastS };
          })();
    const prefs = preferences?.values;
    const streets = streetLines
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => circuit(line) !== null);
    const streetParams = { ...STREET_RUN_DEFAULTS, ...pickStreetParams(projectRunSettings(prefs)), ...w };
    let out;
    try {
      out = await makeReplay({
        rail: topology === null ? null : { topology, colors, replay: rail },
        streetParams,
        streets: streets.map(({ line, index }) => ({ line, index, color: streetLineColor(line) })),
        stopSettings: {
          loading_areas: paramNumber("street.stop_loading_areas", prefs),
          same_name_m: sameNameStationM(prefs),
        },
        parking: await slotsOf(streets, streetParams, parking),
        heights: await streetHeights(streets, fetchHeights),
        planned: true,
        ownVehicles: ownVehicles(),
      });
    } catch (e) {
      throw e instanceof NoReplayServer ? new Error(t("capacity.replay.noServer")) : e;
    }
    setProblems(out.problems);
    setFindings(out.problems);
    setStopped(out.stopped);
    return out.replay;
  };
  // One loader per part shown: a new function on every render made the player load the replay again each time
  // the page drew anew (O30). The player is made again for another part or time (its key).
  const latest = useRef(loadNow);
  latest.current = loadNow;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new part loads anew; the rest is read when it loads
  const load = useCallback(() => latest.current(), [part]);
  return (
    <section aria-labelledby={`${id}-replay`} className="space-y-2">
      <h3 id={`${id}-replay`} className="caps">
        {t("simlab.replay")}
      </h3>
      <div className="grid grid-cols-2 gap-2">
        {!test && (
          <div>
            <label htmlFor={`${id}-day`} className="mb-1 block text-sm font-semibold">
              {t("simlab.day")}
            </label>
            <div className="field">
              <input
                id={`${id}-day`}
                type="date"
                value={day}
                min={`${years.first}-01-01`}
                max={`${years.last}-12-31`}
                onChange={(e) => setDay(e.target.value)}
              />
            </div>
          </div>
        )}
        <div>
          <label htmlFor={`${id}-time`} className="mb-1 block text-sm font-semibold">
            {t("simlab.time")}
          </label>
          <div className="field">
            <input id={`${id}-time`} type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
        </div>
      </div>
      <ReplayChecks problems={part ? problems : []} map={map} />
      {part && (
        <ReplayRiders.Provider value={dayRiders}>
          <ReplayPlayer key={`${part}-${at ?? ""}`} load={load} map={map} visuals={visuals} startAt={at}>
            {stopped && (
              <p className="text-xs text-amber-900">{t("capacity.replay.stopped", { why: tx(stopped) })}</p>
            )}
          </ReplayPlayer>
        </ReplayRiders.Provider>
      )}
    </section>
  );
}
