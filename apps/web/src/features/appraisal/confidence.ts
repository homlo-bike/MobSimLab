/**
 * Confidence labels on the appraisal's results (#314, ADR-0045): how much of each result's uncertainty rests
 * on values nobody has checked. Every input of the tornado chart is moved to its low and its high, the others
 * at their central; its swing on a result is how much that result moves. An input counts as checked when the
 * planner entered it or its source was read (`read` or `secondary` in the assumption library, ADR-0018); an
 * input from another table (the cost tables, the demand run, the benefit tables) counts by the share of that
 * table's values that are checked or the planner's own. The share of the swings resting on unchecked values
 * gives the label: high below `appraisal.confidence.high_below`, low from `appraisal.confidence.low_from`.
 */
import data from "./defaults.generated.json";
import { type Appraisal, INPUT_LABEL, PARAMS, paramValue, type Present } from "./model";

/** Each parameter's share of values whose source was read, by key (appraisal, cost, demand, benefit). */
const CHECKED = (data as unknown as { checked: Record<string, number> }).checked;

export const CONFIDENCE_HIGH = "appraisal.confidence.high_below";
export const CONFIDENCE_LOW = "appraisal.confidence.low_from";

/** The results that get a label: the headline ENPV and ratio, each benefit and the costs. */
export const CONFIDENCE_OF = [
  "enpv",
  "bcr",
  "user",
  "external",
  "health",
  "crowding",
  "reliability",
  "carbon",
  "gdp",
  "fares",
  "costs",
] as const;
export type ConfidenceOf = (typeof CONFIDENCE_OF)[number];

export type Level = "high" | "medium" | "low";

export interface Confidence {
  level: Level;
  /** Share of the result's swings that rests on unchecked values, 0–1. */
  unchecked: number;
  /** The inputs that weigh most on it among the unchecked ones, largest first (at most three). */
  inputs: { name: string; label: string; share: number }[];
}

/** Purpose: whether the planner entered a value for a key, for "*" or any mode. */
function own(prefs: Record<string, number> | undefined, key: string): boolean {
  if (!prefs) return false;
  return Object.keys(prefs).some(
    (k) =>
      (k === key || k.startsWith(`${key}.`)) && typeof prefs[k] === "number" && Number.isFinite(prefs[k]),
  );
}

/**
 * Purpose: the share of a table's values that are checked or the planner's own (0–1), over the library's keys
 * with a prefix.
 */
export function tableChecked(prefix: string, prefs: Record<string, number> | undefined): number {
  const keys = Object.keys(CHECKED).filter((k) => k.startsWith(prefix));
  if (!keys.length) return 0;
  return keys.reduce((s, k) => s + (own(prefs, k) ? 1 : CHECKED[k]!), 0) / keys.length;
}

/**
 * Purpose: how far one tornado input counts as checked (0–1): 1 for a value the planner entered, the share of
 * its library values that were read otherwise; for an input from another table, that table's share.
 * Inputs: the input's name, the project's values, whether the ridership comes from a demand run.
 */
export function inputChecked(
  name: string,
  prefs: Record<string, number> | undefined,
  demand: boolean,
): number {
  if (name.startsWith("input.") && name !== "input.gdp") return tableChecked("cost.", prefs);
  if (name === "ridership") return tableChecked(demand ? "demand." : "benefit.", prefs);
  if (name === "input.gdp") return tableChecked("benefit.", prefs);
  if (own(prefs, name)) return 1;
  return CHECKED[name] ?? 0;
}

/** Purpose: one result's value in a medium case (null where it has none, such as a ratio without costs). */
function valueOf(p: Present, of: ConfidenceOf): number | null {
  const v = of === "bcr" ? p.bcr : p[of];
  return v === null || !Number.isFinite(v) ? null : v;
}

/**
 * Purpose: the confidence label of each result.
 * Inputs: the appraisal, the project's values, whether the ridership comes from a demand run. Output: a label
 * per result, null for a result no input moves. Pure.
 */
export function confidence(
  a: Appraisal,
  prefs: Record<string, number> | undefined,
  demand: boolean,
): Record<ConfidenceOf, Confidence | null> {
  const high = paramValue(CONFIDENCE_HIGH, "*", prefs)[1];
  const low = paramValue(CONFIDENCE_LOW, "*", prefs)[1];
  const checked = new Map(a.sensitivity.map((s) => [s.name, inputChecked(s.name, prefs, demand)]));
  const out = {} as Record<ConfidenceOf, Confidence | null>;
  for (const of of CONFIDENCE_OF) {
    const swings = a.sensitivity.map((s) => {
      const lo = valueOf(s.low, of);
      const hi = valueOf(s.high, of);
      return { name: s.name, swing: lo === null || hi === null ? 0 : Math.abs(hi - lo) };
    });
    const total = swings.reduce((s, x) => s + x.swing, 0);
    if (!(total > 0)) {
      out[of] = null;
      continue;
    }
    const share = swings.map((x) => ({
      name: x.name,
      share: (x.swing * (1 - checked.get(x.name)!)) / total,
    }));
    const unchecked = share.reduce((s, x) => s + x.share, 0);
    out[of] = {
      level: unchecked < high ? "high" : unchecked >= low ? "low" : "medium",
      unchecked,
      inputs: share
        .filter((x) => x.share > 0.005)
        .sort((x, y) => y.share - x.share)
        .slice(0, 3)
        .map((x) => ({
          name: x.name,
          label: PARAMS[x.name]?.label ?? INPUT_LABEL[x.name] ?? x.name,
          share: x.share,
        })),
    };
  }
  return out;
}
