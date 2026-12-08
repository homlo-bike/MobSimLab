/**
 * Crowding and reliability against the base scenario (#304): each line's system test in this design and in
 * the saved scenario the planner picked as the base, found in the archive of tests by network.
 */
import type { AppraisalInput, AppraisalLine } from "./model";
import type { Scenario } from "../tables/scenarioModel";
import { networkKey, type TestArchive } from "../capacity/testSummary";

/** What the appraisal needs to compare with the base scenario. */
export interface BaseInput {
  /** The id of the saved scenario picked as the base (null or absent: none). */
  base?: string | null;
  scenarios: readonly Scenario[];
  archive: TestArchive | null;
  /** `networkKey` of the design now. */
  now: string;
  /** The demand run's value of time an hour (null: no run). */
  votHour: number | null;
}

/**
 * Purpose: the lines with their test in this design and in the base scenario, matched by line id, and why
 * none has one. The two tests must cover the same period.
 * Output: the lines (unchanged without a comparison) and the reason (null when some line has one).
 */
export function withBase(
  lines: AppraisalLine[],
  b: BaseInput,
): { lines: AppraisalLine[]; reason: AppraisalInput["base"] } {
  const s = b.base ? b.scenarios.find((x) => x.id === b.base) : null;
  if (!s) return { lines, reason: "none" };
  const base = b.archive?.tests[networkKey(s.railway, s.streetLines?.lines)];
  const now = b.archive?.tests[b.now];
  if (!base || !now) return { lines, reason: "noTest" };
  if (base.from_s !== now.from_s || base.to_s !== now.to_s) return { lines, reason: "period" };
  if (!(b.votHour && b.votHour > 0)) return { lines, reason: "noVot" };
  let any = false;
  const out = lines.map((l) => {
    const x = now.lines[l.id];
    const y = base.lines[l.id];
    if (!l.shown || !x || !y) return l;
    any = true;
    return { ...l, vsBase: { scheme: x, base: y, votHour: b.votHour! } };
  });
  return any ? { lines: out, reason: null } : { lines, reason: "noLines" };
}
