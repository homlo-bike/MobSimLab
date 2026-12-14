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
import { demandLineLoad, type LineLoad, type LoadLine, lineLoad } from "../capacity/loads";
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
import type { SimulationDetail } from "./api";

/** What the summary is worked out from, besides the simulation. */
export interface ArchiveInputs {
  railway: Network | null;
  streetLines: readonly SavedStreetLine[];
  prefs: Record<string, number> | undefined;
  /** What the Tables tab's ridership estimate needs; without it (and without the others) there are no loads. */
  ridership: RidershipInput | null;
  /** The demand model run picked for ridership: its boardings by stop replace the estimate. */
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
  const shares = {
    peakHour: paramValue("benefit.ridership.peak_hour_share", "*", prefs)[1],
    peakDirection: paramValue("benefit.ridership.peak_direction_share", "*", prefs)[1],
  };
  const infos = cap.lines.map((l) => l.info);
  const plans = [...(railway ? railLoadPlans(railway, infos) : []), ...streetLoadPlans(streets, prefs)];
  const linesAt = (n: string) => plans.filter((p) => p.sequences.some((s) => s.includes(n))).length;
  const zones: RidershipZones = input.ridership
    ? await (input.loadRidership ?? loadZones)(input.ridership).catch(() => ({ zones: [], notes: [] }))
    : { zones: [], notes: [] };
  const demand = input.demandRidership;
  const windows = periodWindows({ values: prefs ?? {} });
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
      continue;
    }
    const names = [...new Set(p.sequences.flat())];
    const est = {
      ...estimatedBoardings(zones.zones, p.mode, names, prefs, input.ridership?.doc ?? null),
      ...(demand ? demandStopBoardings(names, demand, linesAt) : {}),
    };
    const line: LoadLine = { ...p, boardings: lineBoardings(names, est, input.ownBoardings, linesAt) };
    loads[p.key] = lineLoad(line, w.from_s, w.to_s, shares);
  }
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
