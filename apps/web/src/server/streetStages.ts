/**
 * The agents' street line tools in a project's scenarios (stages), with the stage model of the railway tools
 * (`features/scenarios/stages.ts`): a line added in a stage belongs to that stage and every later one, a removal
 * takes it out of the stage and the later ones, and a change from a stage on keeps the old line in the earlier
 * stages and gives the later ones a new version of it (with a new id). A line's stops are its points, so they go
 * with it. Built on the membership lists of `features/scenarios/model.ts` (ADR-0051).
 */
import { membersOf } from "../features/scenarios/model";
import { newLineId } from "../features/street-lines/saved";

type Loose = Record<string, unknown>;

const obj = (x: unknown): Loose => (x && typeof x === "object" && !Array.isArray(x) ? (x as Loose) : {});
const linesOf = (doc: unknown): Loose[] => {
  const v = obj(doc).lines;
  return Array.isArray(v) ? (v as Loose[]) : [];
};
/** A line's key, as the scenario model tells lines apart. */
const keyOf = (x: Loose): string => String(x.id ?? x.name);

/** A line's content without its scenarios, to tell whether a tool changed it. */
function content(x: Loose): string {
  const rest = { ...x };
  delete rest.scenarios;
  return JSON.stringify(rest);
}

/** Purpose: the line with these scenarios, or without a list when it keeps the one it had by default. */
function withList(x: Loose, scenarios: readonly string[] | null): Loose {
  const out = { ...x };
  if (scenarios === null) delete out.scenarios;
  else out.scenarios = [...scenarios];
  return out;
}

/** A new version of a street line, made for the stages from the one worked in on. */
export interface StreetLineVersion {
  list: "street-lines";
  /** The id the line keeps in the earlier stages. */
  from: string;
  /** The new version's id, in the stage worked in and the later ones. */
  to: string;
  /** The scenarios the new version belongs to. */
  scenarios: string[];
}

/** Where a street line change goes among the project's scenarios (`railStages.ts` `stageOf`). */
export interface StreetStage {
  base: string;
  stage: string | null;
  later: string[];
}

/**
 * Purpose: the whole street lines drawing after a tool changed what one stage shows of it: new lines belong to
 * the stage and every later one; a removed line leaves the stage and the later ones; a changed line that also
 * belongs to earlier stages keeps its old form there, and a new version takes the change from the stage on.
 * Lines the stage does not show are kept as they are.
 * Inputs: the whole drawing before, the stage's view of it the tool started from (`scenarioView`), the drawing
 * the tool sent back, the stage and the scenarios after it (`fromStageOn`), and the base scenario.
 * Output: the whole drawing, the new versions, and the ids that changed (old id → new id).
 */
export function streetStageMerge(
  full: unknown,
  view: unknown,
  next: unknown,
  later: readonly string[],
  base: string,
): { doc: Loose; versions: StreetLineVersion[]; moved: Map<string, string> } {
  const laterSet = new Set(later);
  const inLater = (m: readonly string[]) => m.filter((s) => laterSet.has(s));
  const earlier = (m: readonly string[]) => m.filter((s) => !laterSet.has(s));
  const hasOwn = (x: Loose) => Array.isArray(x.scenarios) && (x.scenarios as unknown[]).length > 0;
  const viewed = new Map(linesOf(view).map((x) => [keyOf(x), x]));
  const sent = new Map(linesOf(next).map((x) => [keyOf(x), x]));
  const wholeKeys = new Set(linesOf(full).map(keyOf));
  const versions: StreetLineVersion[] = [];
  const moved = new Map<string, string>();
  const lines: Loose[] = [];
  for (const old of linesOf(full)) {
    const k = keyOf(old);
    const seen = viewed.get(k);
    if (!seen) {
      lines.push(old);
      continue;
    }
    const members = membersOf(old, base);
    const now = sent.get(k);
    if (!now) {
      // Removed in this stage: it stays in the earlier ones only.
      const rest = earlier(members);
      if (rest.length) lines.push(withList(old, rest));
      continue;
    }
    if (content(now) === content(seen)) {
      lines.push(old);
      continue;
    }
    if (!earlier(members).length) {
      lines.push(withList(now, hasOwn(old) ? (old.scenarios as string[]) : null));
      continue;
    }
    // Changed from this stage on: the earlier stages keep the old line, a new version takes the later ones.
    const id = newLineId();
    const scenarios = inLater(members);
    lines.push(withList(old, earlier(members)));
    lines.push(withList({ ...now, id }, scenarios));
    versions.push({ list: "street-lines", from: k, to: id, scenarios });
    moved.set(k, id);
  }
  for (const [k, x] of sent) {
    if (viewed.has(k)) continue;
    let item = x;
    // A line id the stage did not show may already be taken by a line of another scenario.
    if (wholeKeys.has(k)) {
      const id = newLineId();
      moved.set(k, id);
      item = { ...x, id };
    }
    lines.push(hasOwn(item) ? item : withList(item, later));
  }
  return { doc: { ...obj(next), lines }, versions, moved };
}

/**
 * Purpose: the whole street lines drawing after an agent's change, with the scenarios applied: merged with the
 * stage model when the agent worked in a stage, then the line added or changed put in exactly `scenarios` when
 * the agent named them.
 * Inputs: the whole drawing before, the drawing the tool started from (the stage's view, or the whole one), the
 * drawing and the line id the tool gave back, the stage, and the scenarios named.
 * Output: the drawing to save, the line's id after the merge, its scenarios, and the new versions.
 */
export function streetStageResult(
  full: unknown,
  start: unknown,
  done: { doc: unknown; lineId: string | null },
  where: StreetStage,
  scenarios: readonly string[] | undefined,
): { doc: Loose; lineId: string | null; lineScenarios: string[] | null; versions?: StreetLineVersion[] } {
  let doc = { ...obj(done.doc), lines: linesOf(done.doc) };
  let lineId = done.lineId;
  let versions: StreetLineVersion[] | undefined;
  if (where.stage) {
    const m = streetStageMerge(full, start, done.doc, where.later, where.base);
    doc = m.doc as typeof doc;
    versions = m.versions;
    if (lineId !== null) lineId = m.moved.get(lineId) ?? lineId;
  }
  if (scenarios?.length && lineId !== null)
    doc = { ...doc, lines: doc.lines.map((l) => (keyOf(l) === lineId ? withList(l, scenarios) : l)) };
  const line = lineId === null ? undefined : doc.lines.find((l) => keyOf(l) === lineId);
  return {
    doc,
    lineId,
    lineScenarios: line ? membersOf(line, where.base) : null,
    ...(versions?.length ? { versions } : {}),
  };
}
