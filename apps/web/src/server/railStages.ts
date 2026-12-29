/**
 * The agents' railway tools in a project's scenarios (stages): a change made in one stage, with what it carries
 * into the later stages (`features/scenarios/stages.ts`), and the scenarios to put new or changed objects in.
 */
import { baseOf, type ScenarioListDoc, scenarioList, scenarioView } from "../features/scenarios/model";
import {
  fromStageOn,
  railIds,
  type StageVersion,
  stageMerge,
  withMembersOf,
} from "../features/scenarios/stages";
import type { Network } from "../features/railways/types";

/** Where an agent's railway change goes among the project's scenarios. */
export interface StageAsk {
  /** The stage worked in: the tool sees that scenario, and the change applies from it on. */
  scenario?: string;
  /** The scenarios the object added or changed belongs to, exactly. */
  scenarios?: string[];
}

/** The name the default scenario has until the planner names it (the page shows it in their language). */
export const DEFAULT_SCENARIO_NAME = "Default";

/** Purpose: the project's scenarios, in order, as the page lists them. */
export function projectScenarios(doc: unknown) {
  return scenarioList((doc ?? null) as ScenarioListDoc | null, DEFAULT_SCENARIO_NAME);
}

/**
 * Purpose: check the scenarios an agent named. Output: the base scenario, the stage and the stages from it on.
 * Errors: a message for the agent naming the project's scenarios when one is not there, or when `scenarios`
 * reaches before the stage worked in.
 */
export function stageOf(
  scenariosDoc: unknown,
  ask: StageAsk,
): { base: string; stage: string | null; later: string[] } {
  const list = projectScenarios(scenariosDoc);
  const base = baseOf((scenariosDoc ?? null) as ScenarioListDoc | null);
  const known = () => list.map((s) => `${s.id} (${s.name})`).join(", ");
  for (const id of [...(ask.scenario ? [ask.scenario] : []), ...(ask.scenarios ?? [])])
    if (!list.some((s) => s.id === id))
      throw new Error(`the project has no scenario "${id}"; its scenarios, in order, are: ${known()}`);
  if (ask.scenarios && !ask.scenarios.length) throw new Error("scenarios needs at least one scenario");
  if (!ask.scenario) return { base, stage: null, later: [] };
  const later = fromStageOn(list, ask.scenario);
  const outside = (ask.scenarios ?? []).filter((s) => !later.includes(s));
  if (outside.length)
    throw new Error(
      `scenarios can only name ${ask.scenario} and the scenarios after it when you work in ${ask.scenario}, so ` +
        `the earlier stages keep the old form; ${outside.join(", ")} come before it`,
    );
  return { base, stage: ask.scenario, later };
}

/** Purpose: the railway one scenario shows (the whole railway without one). */
export function railwayIn(railway: Network | null, stage: string | null, base: string): Network | null {
  if (!railway || !stage) return railway;
  return scenarioView("railway", railway, stage, base) as Network;
}

/** What a change gives back about the scenarios. */
export interface StageDone {
  doc: Network;
  made: number | string | null;
  made_ids?: number[];
  /** New versions made for the stage worked in and the later ones. */
  versions?: StageVersion[];
}

/**
 * Purpose: the whole railway after a change, with the scenarios applied.
 * Inputs: the whole railway before, the railway the tool started from (the stage's view, or the whole one), the
 * railway and ids the tool gave back, the stage, and whether the change was a change of one object (its new
 * form then takes `scenarios` too) or a join or take-over (only the objects it made do).
 */
export function stageResult(
  full: Network | null,
  start: Network | null,
  done: { doc: Network; made: number | string | null; made_ids?: number[] },
  where: { base: string; stage: string | null; later: string[] },
  scenarios: string[] | undefined,
  changesOne: boolean,
): StageDone {
  let doc: Network = done.doc;
  let made = done.made;
  let madeIds = done.made_ids;
  let versions: StageVersion[] | undefined;
  let fresh: Set<number | string>;
  if (where.stage) {
    const m = stageMerge(full, start, done.doc, where.later, where.base);
    doc = m.doc as unknown as Network;
    versions = m.versions;
    const moved = new Map<number | string, number | string>([
      ...m.versions.map((v) => [v.from, v.to] as const),
      ...m.made,
    ]);
    const to = (id: number | string) => moved.get(id) ?? id;
    if (made !== null) made = to(made);
    if (madeIds) madeIds = madeIds.map((id) => to(id) as number);
    fresh = new Set(m.made.values());
  } else {
    const had = railIds(full);
    fresh = new Set([...railIds(doc)].filter((id) => !had.has(id)));
  }
  if (scenarios?.length) {
    const ids = new Set(fresh);
    if (changesOne && made !== null) ids.add(made);
    doc = withMembersOf(doc, ids, scenarios) as unknown as Network;
  }
  return {
    doc,
    made,
    ...(madeIds ? { made_ids: madeIds } : {}),
    ...(versions?.length ? { versions } : {}),
  };
}

/** What one change of a batch made (`railEdit.ts` `RailBatchMade`). */
export interface StageItem {
  made: number | string | null;
  made_ids?: number[];
}

/**
 * Purpose: the whole railway after a batch of changes, with the scenarios applied as {@link stageResult} applies
 * them to one change's, and each change's made ids as the stage's merge numbers them (a new version takes a new
 * id). Every change's elements are new or changed in the stage; none takes `scenarios` as a change of one object.
 */
export function stageBatch<T extends StageItem>(
  full: Network | null,
  start: Network | null,
  done: { doc: Network; items: T[] },
  where: { base: string; stage: string | null; later: string[] },
  scenarios: string[] | undefined,
): StageDone & { items: T[] } {
  const ids = done.items.flatMap((it) => [
    ...(typeof it.made === "number" ? [it.made] : []),
    ...(it.made_ids ?? []),
  ]);
  const { made_ids: moved = ids, ...staged } = stageResult(
    full,
    start,
    { doc: done.doc, made: null, made_ids: ids },
    where,
    scenarios,
    false,
  );
  let at = 0;
  const items = done.items.map((it) => {
    const made = typeof it.made === "number" ? moved[at++]! : it.made;
    const madeIds = it.made_ids?.map(() => moved[at++]!);
    return { ...it, made, ...(madeIds ? { made_ids: madeIds } : {}) };
  });
  return { ...staged, items };
}
