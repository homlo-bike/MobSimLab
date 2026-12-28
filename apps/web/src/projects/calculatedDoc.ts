/**
 * The drawing the tabs' long calculations were last worked out from. The tabs that show results of a drawing
 * (Tables, Costs, Timetables and Schematic for the railway) calculate from this copy, not from the drawing as it
 * is now: after a change they open at once with the last results, marked out of date, and work them out again
 * only when the planner asks (Recalculate). A drawing nothing was worked out from yet is not calculated either
 * until the planner asks (Calculate): the first calculation of a large railway takes a minute. The copy is kept with the project's kept answers
 * (projects/keptAnswers.ts), so it is saved with the project and travels in its `.mslab` file next to the answers
 * worked out from it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { answersReady, recallAnswer, rememberAnswer } from "./keptAnswers";

/** What the tabs calculate from, and whether the drawing has changed since. */
export interface CalculatedDoc<T> {
  /** The drawing the results are worked out from: the drawing as it is, or as it was at the last calculation. */
  doc: T | null;
  /** The drawing has changed since the results were worked out. */
  stale: boolean;
  /** Nothing was worked out from the drawing yet: `doc` is null until `recalculate` (the planner's Calculate). */
  pending: boolean;
  /** False until the project's saved answers were read: nothing should be calculated before. */
  ready: boolean;
  /** Works the results out from the drawing as it is now. */
  recalculate: () => void;
  /**
   * Takes a drawing as the one the results are worked out from, without a way back for `cancel`: a change made
   * in the tab that shows the results applies at once.
   */
  adopt: (doc: T) => void;
  /**
   * Goes back to the drawing the results were worked out from before the last `recalculate` (a calculation
   * that was cancelled).
   */
  cancel: () => void;
  /** The calculation started by `recalculate` ended: `cancel` no longer goes back before it. */
  settle: () => void;
}

/** The kept drawing of a project nothing was calculated from. */
const NOTHING = "null";

/** Purpose: what a project's last calculated drawing is kept by, among its kept answers. */
export function calculatedKey(projectId: string, name: string): string {
  return `calculated\u0000${projectId}\u0000${name}`;
}

/**
 * Purpose: the name a scenario's calculated drawing is kept by: each scenario keeps its own, so switching scenario
 * shows its results as last calculated without working them out again.
 */
export function scenarioCalculatedName(name: string, scenario: string): string {
  return `${name}\u0000${scenario}`;
}

/**
 * Purpose: the drawing the tabs calculate from. The first time (nothing kept, or nothing drawn when it was kept)
 * there is none until `recalculate`; from then on it stays as it was at the last calculation until `recalculate`.
 * Inputs: the project id; a name for the drawing; the drawing as it is now (null: none); whether the drawings were
 * loaded; whether a drawing holds nothing to calculate from; whether a tab that calculates from it shows (the
 * project's saved answers are read only then); and the name it was kept by before (a project calculated before
 * scenarios kept their own), read while nothing is kept by `name`.
 * Output: see `CalculatedDoc`. Side effects: keeps the calculated drawing with the project's kept answers.
 */
export function useCalculatedDoc<T>(
  projectId: string,
  name: string,
  live: T | null,
  loaded: boolean,
  isEmpty: (doc: T | null) => boolean,
  wanted = true,
  formerName?: string,
): CalculatedDoc<T> {
  const key = calculatedKey(projectId, name);
  const formerKey = formerName === undefined ? null : calculatedKey(projectId, formerName);
  // The project whose saved answers were read (they are read when a tab that calculates first shows).
  const [read, setRead] = useState<string | null>(null);
  useEffect(() => {
    if (!wanted || read === projectId) return;
    let on = true;
    void answersReady().then(() => on && setRead(projectId));
    return () => {
      on = false;
    };
  }, [wanted, projectId, read]);
  const ready = read === projectId && loaded;
  // Once per drawing object: a large drawing is not written out on every render.
  const liveJson = useMemo(() => JSON.stringify(live ?? null), [live]);
  // The JSON of the calculated drawing; undefined until read from the kept answers.
  const [kept, setKept] = useState<{ key: string; json: string } | undefined>(undefined);
  useEffect(() => {
    if (!ready || kept?.key === key) return;
    setKept({ key, json: recallAnswer(key) ?? (formerKey ? recallAnswer(formerKey) : undefined) ?? NOTHING });
    // Read once per project, when its drawings and answers are there.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per project; `kept` is what this effect sets
  }, [ready, key]);
  const current = kept?.key === key ? kept.json : undefined;
  // One object per kept drawing: the tabs work out again whenever the railway object changes, so a new parse
  // on every render would keep them calculating while the results are out of date.
  const keptDoc = useMemo<T | null>(() => {
    if (current === undefined) return null;
    try {
      return JSON.parse(current) as T | null;
    } catch {
      return null;
    }
  }, [current]);
  // The drawing calculated from before the last `recalculate`, for `cancel`.
  const before = useRef<{ key: string; json: string } | null>(null);
  const recalculate = useCallback(() => {
    before.current = { key, json: current ?? NOTHING };
    setKept({ key, json: liveJson });
    rememberAnswer(key, liveJson);
  }, [key, liveJson, current]);
  const settle = useCallback(() => {
    before.current = null;
  }, []);
  const adopt = useCallback(
    (doc: T) => {
      const json = JSON.stringify(doc ?? null);
      setKept({ key, json });
      rememberAnswer(key, json);
    },
    [key],
  );
  const cancel = useCallback(() => {
    const b = before.current;
    before.current = null;
    if (!b) {
      // Not started by `recalculate` (results that were no longer kept): back to not calculated, for now.
      setKept({ key, json: NOTHING });
      return;
    }
    if (b.key !== key) {
      // Started for another scenario, switched from since: that scenario goes back, the one shown stays.
      rememberAnswer(b.key, b.json);
      return;
    }
    setKept(b);
    rememberAnswer(key, b.json);
  }, [key]);
  if (current === undefined || current === liveJson)
    return {
      doc: live,
      stale: false,
      pending: false,
      ready: ready && current !== undefined,
      recalculate,
      adopt,
      cancel,
      settle,
    };
  // Nothing was calculated yet (or only from an empty drawing): the planner starts the first calculation.
  if (isEmpty(keptDoc))
    return isEmpty(live)
      ? { doc: live, stale: false, pending: false, ready: true, recalculate, adopt, cancel, settle }
      : { doc: null, stale: false, pending: true, ready: true, recalculate, adopt, cancel, settle };
  return { doc: keptDoc, stale: true, pending: false, ready: true, recalculate, adopt, cancel, settle };
}
