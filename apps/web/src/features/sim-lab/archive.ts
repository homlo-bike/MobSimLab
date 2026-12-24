/**
 * The test of a finished simulation as the appraisal's crowding and reliability benefits read it (#304): the
 * same summary the system test kept (`capacity/testSummary.ts`), for the period the simulation ran its capacity
 * in (one period, or the morning peak of a full simulation), saved by network in the project's `test-archive`.
 */
import type { ResultsApi } from "../../projects/results";
import { paramValue } from "../benefits/params";
import { periodWindows } from "../demand/bundle";
import { type DemandRidership, demandStopBoardings } from "../demand/ridership";
import { pickStreetParams, railLoadPlans, streetLoadPlans } from "../capacity/loadPlans";
import { demandLineLoad, type LineLoad, type LoadLine, type LoadShares, lineLoad } from "../capacity/loads";
import { dwellModel, stopDwells, trainsPerHour } from "../capacity/dwells";
import type { LineInfo } from "../capacity/types";
import { engineLines } from "../railways/serviceLines";
import { projectServiceDay } from "../journey-planner/network";
import { projectRunSettings } from "../capacity/projectSettings";
import { type StreetRunner, runStreetsOnServer } from "../capacity/replayClient";
import {
  type Boardings,
  estimatedBoardings,
  lineBoardings,
  loadZones,
  type RidershipInput,
  type RidershipZones,
} from "../capacity/ridership";
import { circuit, STREET_RUN_DEFAULTS } from "../capacity/streetRun";
import {
  networkKey,
  type TestArchive,
  type TestSummary,
  testSummary,
  withTest,
} from "../capacity/testSummary";
import type { Network } from "../railways/types";
import type { SavedStreetLine } from "../street-lines/saved";
import { paramNumber, sameNameStationM } from "../../workspace/preferences";
import type { LineStopBoardings } from "../road-sim/replayRiders";
import type { SimulationDetail } from "./api";
import { engineTrains } from "../railways/lineFleet";

/** What the summary is worked out from, besides the simulation. */
export interface ArchiveInputs {
  railway: Network | null;
  streetLines: readonly SavedStreetLine[];
  prefs: Record<string, number> | undefined;
  /** What the Tables tab's ridership estimate needs; without it (and without the others) there are no loads. */
  ridership: RidershipInput | null;
  /** The latest full simulation's demand model riders: their boardings by stop replace the estimate. */
  demandRidership: DemandRidership | null;
  /** The planner's own weekday boardings per station or stop. */
  ownBoardings: Boardings | undefined;
  loadRidership?: (input: RidershipInput) => Promise<RidershipZones>;
  runStreets?: StreetRunner;
  now?: Date;
}

/**
 * Purpose: the test summary of a finished simulation: each rail line's planned point in the capacity period,
 * the street lines run together in that period, and every line's passenger load.
 * Output: the summary and the network's key, or null when the simulation has no capacity period, no loads or
 * no line with both.
 */
export async function simulationTest(
  sim: SimulationDetail,
  input: ArchiveInputs,
): Promise<{ key: string; summary: TestSummary } | null> {
  const caps = sim.result?.capacity ?? {};
  const capKey = "test" in caps ? "test" : "am" in caps ? "am" : Object.keys(caps)[0];
  const cap = capKey ? caps[capKey] : undefined;
  const step = sim.result?.steps.find((s) => s.key === `capacity:${capKey}`);
  if (!cap || step?.from_s === undefined || step.to_s === undefined) return null;
  const w = { from_s: step.from_s, to_s: step.to_s };
  const { railway, prefs } = input;
  const streets = input.streetLines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => circuit(line) !== null);
  const streetResults = streets.length
    ? (
        await (input.runStreets ?? runStreetsOnServer)(
          streets,
          { ...STREET_RUN_DEFAULTS, ...pickStreetParams(projectRunSettings(prefs)), ...w },
          {
            loading_areas: paramNumber("street.stop_loading_areas", prefs),
            same_name_m: sameNameStationM(prefs),
          },
        )
      ).lines
    : [];
  const shares = loadShares(prefs);
  const infos = cap.lines.map((l) => l.info);
  const loads = await simulationLoads(input, infos, w);
  if (!Object.values(loads).some((l) => l.daily > 0)) return null;
  const summary = testSummary(
    cap.lines.map((l) => ({ id: l.info.id, name: l.info.name, planned: l.planned })),
    streetResults,
    loads,
    w.from_s,
    w.to_s,
    shares,
    input.now,
  );
  if (!Object.keys(summary.lines).length) return null;
  return { key: networkKey(railway, input.streetLines), summary };
}

/** Purpose: the shares of the day's riders in the peak hour and in its busier direction (project or library). */
function loadShares(prefs: Record<string, number> | undefined): LoadShares {
  return {
    peakHour: paramValue("benefit.ridership.peak_hour_share", "*", prefs)[1],
    peakDirection: paramValue("benefit.ridership.peak_direction_share", "*", prefs)[1],
  };
}

/**
 * Purpose: the riders of each line, and the stops the drawn trains stand longer at, from the Tables tab's
 * estimate, the latest full simulation's riders and the planner's own boardings, as the system test worked them
 * out. Output: per drawn rail line its boardings and the dwell at each of its stations in the period.
 */
async function ridersOf(input: ArchiveInputs, infos: readonly LineInfo[]) {
  const { railway, prefs } = input;
  const streets = input.streetLines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => circuit(line) !== null);
  const plans = [...(railway ? railLoadPlans(railway, [...infos]) : []), ...streetLoadPlans(streets, prefs)];
  const linesAt = (n: string) => plans.filter((p) => p.sequences.some((s) => s.includes(n))).length;
  const zones: RidershipZones = input.ridership
    ? await (input.loadRidership ?? loadZones)(input.ridership).catch(() => ({ zones: [], notes: [] }))
    : { zones: [], notes: [] };
  const demand = input.demandRidership;
  const boardingsOf = (p: { mode: string; sequences: string[][] }) => {
    const names = [...new Set(p.sequences.flat())];
    const est = {
      ...estimatedBoardings(zones.zones, p.mode, names, prefs, input.ridership?.doc ?? null),
      ...(demand ? demandStopBoardings(names, demand, linesAt) : {}),
    };
    return lineBoardings(names, est, input.ownBoardings, linesAt);
  };
  return { plans, boardingsOf, linesAt };
}

/**
 * Purpose: with the ridership estimates on, how long the drawn trains stand at each station in the period:
 * longer where many people board and alight (capacity/dwells.ts), as the system test sent them to the server.
 * Output: per rail line id the dwell at each of its stations (null: the usual one); empty without riders.
 */
export async function simulationDwells(
  input: ArchiveInputs,
  w: { from_s: number; to_s: number },
): Promise<Record<string, (number | null)[]>> {
  const { railway, prefs } = input;
  if (!railway) return {};
  const { plans, boardingsOf } = await ridersOf(input, []);
  const byId = new Map(plans.filter((p) => p.key.startsWith("rail:")).map((p) => [p.id, p]));
  const out: Record<string, (number | null)[]> = {};
  for (const l of engineLines(railway, railway.lines ?? [], prefs)) {
    const p = byId.get(l.id);
    if (!p) continue;
    const line: LoadLine = { ...p, perHour: (h) => trainsPerHour(l, h), boardings: boardingsOf(p) };
    const usual = l.dwell_s ?? paramNumber("mode.dwell_s", prefs, l.mode);
    out[l.id] = stopDwells(
      line,
      engineTrains(l).meanLengthM ?? l.vehicle.length_m * l.units,
      usual,
      dwellModel(prefs, l.mode),
      w.from_s,
      w.to_s,
      loadShares(prefs),
    ).dwells;
  }
  return out;
}

/** The worker's dwell plan (worker/src/mobsim_worker/jobs/dwells.py): what each station's dwell is worked out from. */
export interface DwellPlan {
  window: { from_s: number; to_s: number };
  shares: { peak_hour: number; peak_direction: number };
  day: { first_s: number; last_s: number; peaks: [number, number][] };
  lines: {
    id: string;
    sequences: string[][];
    loop: boolean;
    boardings: Record<string, number>;
    /** Stations with the planner's own number, which the demand model does not replace. */
    own: string[];
    /** Lines that call at each station, among which the demand model's boardings there are shared. */
    lines_at: Record<string, number>;
    train_length_m: number;
    usual_s: number;
    model: ReturnType<typeof dwellModel>;
    first_s: number;
    last_s: number;
    peak_headway_s: number;
    offpeak_headway_s: number;
    peaks?: [number, number][];
  }[];
}

/**
 * Purpose: what the server works each station's dwell out from once the simulation's Ridership step has run
 * (its boardings in place of the estimate), as `simulationDwells` works it out here. Null without rail lines.
 */
export async function simulationDwellPlan(
  input: ArchiveInputs,
  w: { from_s: number; to_s: number },
): Promise<DwellPlan | null> {
  const { railway, prefs } = input;
  if (!railway) return null;
  const { plans, boardingsOf, linesAt } = await ridersOf(input, []);
  const byId = new Map(plans.filter((p) => p.key.startsWith("rail:")).map((p) => [p.id, p]));
  const own = new Set(Object.keys(input.ownBoardings ?? {}).map(normName));
  const shares = loadShares(prefs);
  const day = projectServiceDay();
  const lines: DwellPlan["lines"] = [];
  for (const l of engineLines(railway, railway.lines ?? [], prefs)) {
    const p = byId.get(l.id);
    if (!p) continue;
    const names = [...new Set(p.sequences.flat())];
    lines.push({
      id: l.id,
      sequences: p.sequences,
      loop: p.loop,
      boardings: boardingsOf(p),
      own: names.filter((n) => own.has(normName(n))),
      lines_at: Object.fromEntries(names.map((n) => [n, linesAt(n)])),
      train_length_m: l.vehicle.length_m * l.units,
      usual_s: l.dwell_s ?? paramNumber("mode.dwell_s", prefs, l.mode),
      model: dwellModel(prefs, l.mode),
      first_s: l.first_s,
      last_s: l.last_s,
      peak_headway_s: l.peak_headway_s,
      offpeak_headway_s: l.offpeak_headway_s,
      ...(l.peaks ? { peaks: l.peaks } : {}),
    });
  }
  if (!lines.length) return null;
  return {
    window: w,
    shares: { peak_hour: shares.peakHour, peak_direction: shares.peakDirection },
    day: { first_s: day.firstS, last_s: day.lastS, peaks: day.peaks },
    lines,
  };
}

/**
 * Purpose: each line's weekday boardings at each of its stops, as the passenger loads count them (the planner's
 * own number shared among the lines that call there, else the latest full simulation's demand model, else the
 * Tables tab's estimate), with where each comes from. For the replay's station pop-up.
 * Output: by line key (`rail:<id>`, `street:<index>`, the network timetable's route ids), by stop name.
 */
export async function simulationBoardings(
  input: ArchiveInputs,
): Promise<Record<string, Record<string, LineStopBoardings>>> {
  const { plans, boardingsOf } = await ridersOf(input, []);
  const own = new Set(Object.keys(input.ownBoardings ?? {}).map(normName));
  const demand = new Set(Object.keys(input.demandRidership?.stops ?? {}).map(normName));
  const out: Record<string, Record<string, LineStopBoardings>> = {};
  for (const p of plans) {
    const line: Record<string, LineStopBoardings> = {};
    for (const [name, weekday] of Object.entries(boardingsOf(p))) {
      const n = normName(name);
      line[name] = { weekday, source: own.has(n) ? "own" : demand.has(n) ? "demand" : "estimate" };
    }
    out[p.key] = line;
  }
  return out;
}

const normName = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/**
 * Purpose: every line's passenger load in a period of a simulation: the demand run's riders on each section
 * where it assigned the line, else the boardings at its stops; each drawn rail line with the stop its trains
 * stand longest at. Output: loads by line key (`rail:<id>`, `street:<index>`).
 */
export async function simulationLoads(
  input: ArchiveInputs,
  infos: readonly LineInfo[],
  w: { from_s: number; to_s: number },
): Promise<Record<string, LineLoad>> {
  const { railway, prefs } = input;
  const { plans, boardingsOf } = await ridersOf(input, infos);
  const demand = input.demandRidership;
  const windows = periodWindows({ values: prefs ?? {} });
  const shares = loadShares(prefs);
  const rail = new Map(
    railway ? engineLines(railway, railway.lines ?? [], prefs).map((l) => [l.id, l] as const) : [],
  );
  const loads: Record<string, LineLoad> = {};
  for (const p of plans) {
    const sections = demand?.sections?.[p.key];
    if (sections?.length && demand?.periodHours) {
      loads[p.key] = demandLineLoad(
        p,
        demand.lines[p.key] ?? 0,
        { patterns: sections, hours: demand.periodHours, windows, factor: demand.frequency?.[p.key] ?? 1 },
        w.from_s,
        w.to_s,
      );
    } else {
      const line: LoadLine = { ...p, boardings: boardingsOf(p) };
      loads[p.key] = lineLoad(line, w.from_s, w.to_s, shares);
    }
    const l = p.key.startsWith("rail:") ? rail.get(p.id) : undefined;
    if (l) {
      const line: LoadLine = { ...p, perHour: (h) => trainsPerHour(l, h), boardings: boardingsOf(p) };
      const { longest } = stopDwells(
        line,
        engineTrains(l).meanLengthM ?? l.vehicle.length_m * l.units,
        l.dwell_s ?? paramNumber("mode.dwell_s", prefs, l.mode),
        dwellModel(prefs, l.mode),
        w.from_s,
        w.to_s,
        shares,
      );
      if (longest) loads[p.key]!.dwell = longest;
    }
  }
  return loads;
}

/**
 * Purpose: keep a finished simulation's test in the project's archive, for the appraisal.
 * Side effects: reads and saves the project's `test-archive` result. Failures are left out: the appraisal then
 * has no crowding benefit for this network, as before any test.
 */
export async function archiveSimulation(
  sim: SimulationDetail,
  input: ArchiveInputs,
  results: ResultsApi,
): Promise<boolean> {
  const found = await simulationTest(sim, input);
  if (!found) return false;
  const kept = await results.load<TestArchive>("test-archive");
  await results.save("test-archive", withTest(kept?.value ?? null, found.key, found.summary), "");
  return true;
}
