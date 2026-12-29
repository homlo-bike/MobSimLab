/**
 * Each scenario's latest Run timetable in the project's `rail-timetable` document (no browser or engine needs, so
 * the server's agent publishing keeps them alike): the top level is the latest Run's timetable, with the scenario
 * it is of and when it ran, which the server's runs and exports read; `others` holds the latest Run of every
 * other scenario.
 */
import { baseOf, type ScenarioListDoc } from "../scenarios/model";
import type { RunTimetable } from "./runTimetable";

/** The `rail-timetable` document: the latest Run's timetable, and the latest of each other scenario. */
export type RunTimetableDoc = RunTimetable & {
  /** The latest Run's timetable of each other scenario, by scenario id. */
  others?: Record<string, RunTimetable>;
};

/**
 * The scenario of a timetable planned on the whole railway, every scenario's objects together (an agent's publish
 * naming no scenario in a project with stages): it is no scenario's own, so none shows it, and it is not kept in
 * `others` once a scenario's Run replaces it.
 */
export const WHOLE_RAILWAY = "*";

/** Most a saved document holds (the API's `MAX_DRAWING_BYTES`, less room for the request around it). */
export const MAX_TIMETABLE_DOC_BYTES = 7.5 * 1024 * 1024;

/** Purpose: a timetable without the other scenarios' (a copy when it had them). */
function withoutOthers(doc: RunTimetableDoc): RunTimetable {
  if (!("others" in doc)) return doc;
  const out: RunTimetableDoc = { ...doc };
  delete out.others;
  return out;
}

const shownCache = new WeakMap<object, Map<string, RunTimetable | null>>();

/**
 * Purpose: the timetable of one scenario's latest Run, from the `rail-timetable` document. The same object comes
 * back while the document is the same, so what is worked out from it is not worked out again.
 * Inputs: the document (or null), the scenario and the project's base scenario (a timetable saved before
 * scenarios kept their own counts as the base's).
 * Output: the scenario's timetable, without the other scenarios'; null when the scenario has not run.
 */
export function scenarioTimetable(
  doc: RunTimetableDoc | null | undefined,
  scenario: string,
  base: string,
): RunTimetable | null {
  if (!doc || typeof doc !== "object") return null;
  const key = `${scenario}\n${base}`;
  let byKey = shownCache.get(doc);
  if (byKey?.has(key)) return byKey.get(key)!;
  let out: RunTimetable | null;
  if ((doc.scenario ?? base) === scenario) {
    out = doc.others === undefined ? doc : withoutOthers(doc);
  } else {
    out = doc.others && Object.hasOwn(doc.others, scenario) ? doc.others[scenario]! : null;
  }
  if (!byKey) shownCache.set(doc, (byKey = new Map()));
  byKey.set(key, out);
  return out;
}

/**
 * Purpose: the `rail-timetable` document after a Run of one scenario: its new timetable at the top level (with
 * the scenario and the time), the scenario that was there before moved into `others`, and the timetables of
 * scenarios no longer in the project left out. When the document would be too large to save, the other
 * scenarios' oldest timetables are left out until it fits (they come back with their next Run).
 * Inputs: the document before (or null), the new timetable, the scenario it is of, the base scenario, the
 * project's scenario ids, when it ran (ISO 8601) and the size limit (tests pass a small one).
 * Output: the document to save.
 */
export function withScenarioTimetable(
  doc: RunTimetableDoc | null | undefined,
  made: RunTimetable,
  scenario: string,
  base: string,
  scenarioIds: readonly string[],
  at: string,
  maxBytes: number = MAX_TIMETABLE_DOC_BYTES,
): RunTimetableDoc {
  // An own-property map: an id such as "constructor" is a key like any other.
  const others: Record<string, RunTimetable> = Object.create(null);
  for (const [id, tt] of Object.entries(doc?.others ?? {})) others[id] = tt;
  if (doc && typeof doc === "object" && Array.isArray(doc.trips)) {
    const was = doc.scenario ?? base;
    if (was !== scenario && was !== WHOLE_RAILWAY) others[was] = { ...withoutOthers(doc), scenario: was };
  }
  delete others[scenario];
  for (const id of Object.keys(others)) if (!scenarioIds.includes(id)) delete others[id];
  const top: RunTimetable = { ...withoutOthers(made), scenario, at };
  const docOf = (): RunTimetableDoc => (Object.keys(others).length ? { ...top, others: { ...others } } : top);
  const size = (d: unknown) => new TextEncoder().encode(JSON.stringify(d)).length;
  let out = docOf();
  // The oldest first; one without a time (saved before) is the oldest.
  const oldest = Object.keys(others).sort((a, b) => (others[a]!.at ?? "").localeCompare(others[b]!.at ?? ""));
  while (oldest.length && size(out) > maxBytes) {
    delete others[oldest.shift()!];
    out = docOf();
  }
  return out;
}

/**
 * Purpose: the trains of the base scenario's latest Run, for what is worked out for the project as a whole
 * without a scenario shown (the server's runs, Tables and exports, a snapshot of another project), as their
 * riders are the base scenario's too.
 * Inputs: the `rail-timetable` document and the `scenarios` document (null: the default base).
 * Output: the base scenario's timetable; null when it has not run.
 */
export function baseTimetable(doc: unknown, scenarios: unknown): RunTimetable | null {
  const base = baseOf((scenarios ?? null) as ScenarioListDoc | null);
  return scenarioTimetable((doc ?? null) as RunTimetableDoc | null, base, base);
}
