/**
 * The project's scenarios (stages) for an agent, as Project preferences → Scenarios lists, creates and renames them
 * (`features/scenarios/useScenarios.ts`), with the page's own functions.
 */
import type { DrawingKind } from "../projects/drawings";
import {
  baseOf,
  copyMembersIn,
  MAX_SCENARIO_COUNT,
  newScenarioId,
  SCENARIO_KINDS,
  type ScenarioDef,
  type ScenarioListDoc,
} from "../features/scenarios/model";
import { projectScenarios } from "./railStages";

/** What an agent asks of the project's scenarios. */
export type ScenarioEditAsk =
  | { action: "list" }
  | { action: "create"; name: string; copy_from?: string | null }
  | { action: "rename"; scenario: string; name: string };

/** The project's scenarios, and the drawings a change gives to save (none for a list). */
export interface ScenarioEditDone {
  scenarios: ScenarioDef[];
  base: string;
  /** The scenario made or renamed. */
  made?: string;
  /** The documents to save, by kind: the scoped drawings a copy changed, then the `scenarios` drawing. */
  save: Partial<Record<DrawingKind, unknown>>;
}

/**
 * Purpose: list, create or rename the project's scenarios. A new scenario comes last in the order, empty or with
 * every object of `copy_from`, which then belong to both.
 * Inputs: the project's drawings (the `scenarios` drawing and the scoped ones), and the ask.
 * Errors: a message for the agent when the scenario is not there, the name is empty or the project has the most
 * scenarios it keeps.
 */
export function scenarioEdit(
  docs: Partial<Record<DrawingKind, unknown>>,
  ask: ScenarioEditAsk,
): ScenarioEditDone {
  const doc = (docs.scenarios ?? null) as ScenarioListDoc | null;
  const list = projectScenarios(doc);
  const base = baseOf(doc);
  const known = () => list.map((s) => `${s.id} (${s.name})`).join(", ");
  const saveList = (next: ScenarioDef[]) => ({
    ...((doc as Record<string, unknown> | null) ?? { scenarios: [] }),
    list: next,
    base,
  });
  if (ask.action === "list") return { scenarios: list, base, save: {} };
  const name = ask.name.trim();
  if (!name) throw new Error("give the scenario a name");
  if (ask.action === "rename") {
    if (!list.some((s) => s.id === ask.scenario))
      throw new Error(`the project has no scenario "${ask.scenario}"; its scenarios are: ${known()}`);
    const next = list.map((s) => (s.id === ask.scenario ? { ...s, name } : s));
    return { scenarios: next, base, made: ask.scenario, save: { scenarios: saveList(next) } };
  }
  if (list.length >= MAX_SCENARIO_COUNT)
    throw new Error(`the project has ${MAX_SCENARIO_COUNT} scenarios, the most it keeps`);
  const from = ask.copy_from ?? null;
  if (from !== null && !list.some((s) => s.id === from))
    throw new Error(`the project has no scenario "${from}" to copy; its scenarios are: ${known()}`);
  const id = newScenarioId(list);
  const save: Partial<Record<DrawingKind, unknown>> = {};
  if (from !== null)
    for (const kind of SCENARIO_KINDS) {
      const full = docs[kind];
      if (full === null || full === undefined) continue;
      const next = copyMembersIn(kind, full, from, id, base);
      if (JSON.stringify(next) !== JSON.stringify(full)) save[kind] = next;
    }
  const next = [...list, { id, name }];
  save.scenarios = saveList(next);
  return { scenarios: next, base, made: id, save };
}
