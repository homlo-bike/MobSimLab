/**
 * The system test as the appraisal's crowding and reliability benefits see it (#304): for each line, its
 * boardings in the tested period, the spread of its lateness, and its riders' hours on board on every link
 * and hour with how full the vehicles were. A summary is kept for each network tested (`test-archive`), so the
 * appraisal can compare this design with a saved scenario that was tested before.
 */
import type { LineTest } from "../appraisal/model";
import { hashText } from "../../projects/inputKey";
import { hourShare, type LineLoad, type LoadShares } from "./loads";
import type { ServiceDay } from "../journey-planner/network";
import type { StreetLineResult } from "./streetRun";
import type { Point } from "./types";

/** The test of one network. */
export interface TestSummary {
  /** ISO time it was tested. */
  savedAt: string;
  /** The tested period, s after midnight. */
  from_s: number;
  to_s: number;
  /** By the appraisal's line id (`rail:<id>`, `street:<index>`), with the line's name. */
  lines: Record<string, LineTest & { name: string }>;
}

/** Summaries by network (`networkKey`), newest last. */
export interface TestArchive {
  tests: Record<string, TestSummary>;
}

/** The most networks the archive keeps: the saved scenarios and the design now. */
export const MAX_TESTS = 21;

/**
 * Purpose: the fingerprint of a network for the archive, the same for the design and for a saved scenario
 * of it: the railway and the street lines.
 */
export function networkKey(railway: unknown, streetLines: unknown): string {
  return hashText(JSON.stringify([railway ?? null, streetLines ?? null]));
}

/**
 * Purpose: one line's test: boardings in the period (the weekday's at the share of each hour), the standard
 * deviation of lateness, and each link-hour's riders times the time on a link (the trip's time over its links).
 * Inputs: the load, the lateness spread s, the time of a circuit s, the period and the hour shares.
 * Output: the test, or null without a load of every link-hour or a circuit time.
 */
export function lineTest(
  load: LineLoad,
  sdLateS: number,
  circuitS: number,
  fromS: number,
  toS: number,
  shares: LoadShares,
  day?: ServiceDay,
): LineTest | null {
  if (!load.period_links || !load.circuit_links || !(circuitS > 0)) return null;
  let share = 0;
  for (let h = Math.floor(fromS / 3600) * 3600; h < toS; h += 3600)
    share += hourShare(h, shares, day) * ((Math.min(toS, h + 3600) - Math.max(fromS, h)) / 3600);
  const linkH = circuitS / load.circuit_links / 3600;
  return {
    boardings: load.daily * share,
    sdLateS,
    links: load.period_links.map(([riders, lf]) => [riders * linkH, lf]),
  };
}

/**
 * Purpose: the summary of a finished test: each rail line by its planned point (time of a trip each way) and
 * each street line by its run (time round its circuit as run), with its load.
 * Output: the summary, with only the lines that have both. No side effects.
 */
export function testSummary(
  rail: readonly { id: string; name: string; planned: Point }[],
  street: readonly StreetLineResult[],
  loads: Record<string, LineLoad>,
  fromS: number,
  toS: number,
  shares: LoadShares,
  now: Date = new Date(),
  day?: ServiceDay,
): TestSummary {
  const lines: TestSummary["lines"] = {};
  for (const l of rail) {
    const load = loads[`rail:${l.id}`];
    const p = l.planned;
    if (!load || p.sd_lateness_s === undefined || !p.run_s) continue;
    // A train runs the line each way: its circuit is two trips.
    const t = lineTest(load, p.sd_lateness_s, 2 * p.run_s, fromS, toS, shares, day);
    if (t) lines[`rail:${l.id}`] = { name: l.name, ...t };
  }
  for (const r of street) {
    const load = loads[`street:${r.index}`];
    if (!load || r.sd_lateness_s === undefined) continue;
    const t = lineTest(load, r.sd_lateness_s, r.run_cycle_s, fromS, toS, shares, day);
    if (t) lines[`street:${r.index}`] = { name: r.name, ...t };
  }
  return { savedAt: now.toISOString(), from_s: fromS, to_s: toS, lines };
}

/** Purpose: the archive with a network's newest test, the oldest dropped past `MAX_TESTS`. */
export function withTest(archive: TestArchive | null, key: string, s: TestSummary): TestArchive {
  const rest = Object.entries(archive?.tests ?? {}).filter(([k]) => k !== key);
  const kept = rest.slice(Math.max(0, rest.length - (MAX_TESTS - 1)));
  return { tests: Object.fromEntries([...kept, [key, s]]) };
}
