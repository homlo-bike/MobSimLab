/**
 * Starting and following the Sim Lab's simulations: the saved list and the run followed in the page, read again
 * while one is going, a finished run kept for the appraisal, building and sending a new run (with its street
 * peaks), and opening a run, also from its comment.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLiveChange } from "../../collab/live";
import { useI18n } from "../../i18n/i18n";
import { engineErrorText, useEngineText } from "../../i18n/engine";
import { depotParking } from "../capacity/parking";
import type { FleetDoc } from "../fleet/model";
import type { buildDrawnNetwork } from "../capacity/drawn";
import { PERIODS } from "../capacity/loadPlans";
import type { CalendarPlan, TableFigures } from "../calendar-run/model";
import { useCalendarPlan } from "../calendar-run/useCalendarPlan";
import type { DepotEngineLoader, SavedDepot } from "../depots/types";
import type { Network, RailEngineLoader } from "../railways/types";
import { analysedDepots, buildScenario } from "../road-sim/scenario";
import type { RoadScenario } from "../road-sim/types";
import type { SignalCorridor } from "../signal-plan/types";
import type { SavedStreetLine } from "../street-lines/saved";
import type { JunctionSetup, StreetSetup } from "../street-setup/types";
import { useReportChecks } from "../../shell/checks";
import type { PreferencesDoc } from "../../workspace/preferences";
import {
  isGoing,
  type RunTag,
  type Simulation,
  type SimulationDetail,
  type SimulationSettings,
  type SimulationsApi,
} from "./api";
import type { CommentObjectType } from "../comments/api";
import { useCommentFocus } from "../comments/focus";
import type { ScenariosState } from "../scenarios/useScenarios";
import {
  type ArchiveInputs,
  archiveSimulation,
  type DwellPlan,
  simulationDwellPlan,
  simulationDwells,
} from "./archive";
import { withStopDwells } from "../capacity/dwells";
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

/** What `useSimLabRun` works with: the Test tab's props as `SimLabTest` defaults them, and its options. */
export interface SimLabRunInput {
  api: SimulationsApi | null;
  canRun: boolean;
  onCalculate?: () => void;
  railway: Network | null;
  preferences: PreferencesDoc | null;
  tables: TableFigures;
  currency: string | null;
  streetLines: readonly SavedStreetLine[];
  pluginLines: Readonly<Record<string, SavedPluginLine>>;
  depots: readonly SavedDepot[];
  setups: readonly StreetSetup[];
  junctions: readonly JunctionSetup[];
  corridors: readonly SignalCorridor[];
  buildDrawn: typeof buildDrawnNetwork;
  loadRail?: RailEngineLoader;
  loadDepots: DepotEngineLoader;
  today: Date;
  pollMs: number;
  results: ResultsApi | null;
  fleet: FleetDoc | null;
  loads?: Pick<
    ArchiveInputs,
    "ridership" | "demandRidership" | "ownBoardings" | "loadRidership" | "runStreets"
  >;
  onSaved?: (list: readonly Simulation[]) => void;
  /** The project's scenarios (the tag of a new run, its source, the scenario a run opens on). */
  scenarios: ScenariosState | null;
  /** The options chosen: the whole system or one period, which period, and the checks. */
  scope: "full" | "period";
  period: string;
  checks: SimulationSettings["checks"];
}

/**
 * Purpose: the state and actions of the Test tab's runs.
 * Inputs: see `SimLabRunInput`. Output: the saved list, the opened and followed runs, the status and error lines,
 * what cannot run, the drawing's errors, whether there are lines to run, what the loads come from, and `start`,
 * `openRun`, `act` (a server action on a run), `took` and `parkingNow`.
 * Side effects: reads the runs from the server (again while one is going), starts runs, keeps a finished one in
 * the project's results, reports the drawing's errors to the Checks list, and switches the scenario shown when a
 * run opens.
 */
export function useSimLabRun({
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
}: SimLabRunInput) {
  const { t } = useI18n();
  const prefs = preferences?.values;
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

  return {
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
  };
}
