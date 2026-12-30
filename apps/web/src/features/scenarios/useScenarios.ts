import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import type { DrawingKind } from "../../projects/drawings";
import type { Drawings } from "../../workspace/useDrawings";
import {
  baseOf,
  copyMembersIn,
  isScoped,
  MAX_SCENARIO_COUNT,
  mergeView,
  newScenarioId,
  type ObjectRef,
  objectMembers,
  SCENARIO_KINDS,
  type ScenarioDef,
  type ScenarioListDoc,
  scenarioList,
  scenarioView,
  shownScenario,
  takenScenarios,
  withObjectMembers,
  withoutScenarioIn,
} from "./model";

/** What the workspace offers about scenarios: the list, the one shown, and the changes to them. */
export interface ScenariosState {
  list: ScenarioDef[];
  /** The scenario the map, the tools and the tables show. */
  shown: string;
  /** The scenario objects without a list of their own belong to. */
  base: string;
  /** A whole drawing, with the objects of every scenario. */
  fullDoc: (kind: DrawingKind) => unknown;
  /** Show another scenario (this person only, kept on the device). */
  choose: (id: string) => void;
  /** Whether the person may change scenarios and what belongs to them. */
  editable: boolean;
  /** The scenarios an object belongs to, or null when it is not saved yet. */
  membersOf: (ref: ObjectRef) => string[] | null;
  /** The scenarios an object cannot be put in: they have their own setup of the same street or junction. */
  takenBy: (ref: ObjectRef) => string[];
  /** Put an object in these scenarios (at least one). */
  setMembers: (ref: ObjectRef, scenarios: readonly string[]) => void;
  /** Add a scenario, with the objects of `copyFrom` when given; returns its id. */
  create: (name: string, copyFrom: string | null) => string | null;
  rename: (id: string, name: string) => void;
  /** Move a scenario up (-1) or down (+1) the list. */
  move: (id: string, by: -1 | 1) => void;
  archive: (id: string, archived: boolean) => void;
  /** Delete a scenario and the objects that belong to it alone; the last scenario stays. */
  remove: (id: string) => void;
  /** Make a full simulation the one the tabs read for a scenario; null: the newest. */
  setSource: (id: string, run: string | null) => void;
}

/** The workspace's scenarios, for the panels that show or change them; null outside a project. */
export const ScenariosContext = createContext<ScenariosState | null>(null);

/** Purpose: the project's scenarios, or null outside a project. */
export function useScenariosState(): ScenariosState | null {
  return useContext(ScenariosContext);
}

const storeKey = (projectId: string) => `msl.scenario.${projectId}`;

function readChosen(projectId: string): string | null {
  try {
    return localStorage.getItem(storeKey(projectId));
  } catch {
    return null;
  }
}

/**
 * Purpose: the project's drawings as the scenario shown sees them, and the scenarios with their changes.
 * Inputs: the project's drawings, its id, whether the person may edit, and the default scenario's name.
 * Output: `drawings` with the same actions, whose scoped documents hold only the scenario's objects and whose
 * changes are merged back into the whole documents; and the scenarios' state.
 */
export function useScenarios(
  raw: Drawings,
  projectId: string,
  editable: boolean,
  defaultName: string,
): { drawings: Drawings; scenarios: ScenariosState } {
  const doc = raw.doc<ScenarioListDoc>("scenarios");
  const list = useMemo(() => scenarioList(doc, defaultName), [doc, defaultName]);
  const base = baseOf(doc);
  const [chosen, setChosen] = useState<string | null>(() => readChosen(projectId));
  const shown = shownScenario(list, chosen);
  // Each switch of scenario opens the tools again from the drawings (their generation changes).
  const [switches, setSwitches] = useState(0);
  const cache = useRef(new Map<DrawingKind, { full: unknown; shown: string; base: string; view: unknown }>());

  const view = useCallback(
    (kind: DrawingKind): unknown => {
      const full = raw.doc(kind);
      if (!isScoped(kind)) return full;
      const hit = cache.current.get(kind);
      if (hit && hit.full === full && hit.shown === shown && hit.base === base) return hit.view;
      const v = scenarioView(kind, full, shown, base);
      cache.current.set(kind, { full, shown, base, view: v });
      return v;
    },
    [raw, shown, base],
  );

  const drawings: Drawings = {
    ...raw,
    doc: <T>(kind: DrawingKind) => view(kind) as T | null,
    generation: (kind: DrawingKind) => raw.generation(kind) + (isScoped(kind) ? switches * 100_000 : 0),
    set: (kind: DrawingKind, next: unknown) => {
      if (!isScoped(kind)) return raw.set(kind, next);
      raw.set(kind, mergeView(kind, raw.doc(kind), next, shown, base));
    },
  };

  const saveList = (next: ScenarioDef[], nextBase = base) =>
    raw.set("scenarios", { ...(doc ?? { scenarios: [] }), list: next, base: nextBase });

  const scenarios: ScenariosState = {
    list,
    shown,
    base,
    fullDoc: (kind) => raw.doc(kind),
    editable,
    choose: (id) => {
      if (id === shown) return;
      try {
        localStorage.setItem(storeKey(projectId), id);
      } catch {
        // A device that keeps nothing shows the first scenario next time.
      }
      setChosen(id);
      setSwitches((n) => n + 1);
    },
    membersOf: (ref) => objectMembers(raw.doc(ref.kind), ref, base, shown),
    takenBy: (ref) => takenScenarios(raw.doc(ref.kind), ref, base, shown),
    setMembers: (ref, ids) => {
      if (!editable || !ids.length) return;
      const full = raw.doc(ref.kind);
      const next = withObjectMembers(full, ref, ids, base, shown);
      if (next === full) return;
      raw.set(ref.kind, next);
      // The tools open again from the drawing, so an object taken out of the scenario shown leaves them.
      if (!ids.includes(shown)) setSwitches((n) => n + 1);
    },
    create: (name, copyFrom) => {
      if (!editable || list.length >= MAX_SCENARIO_COUNT || !name.trim()) return null;
      const id = newScenarioId(list);
      if (copyFrom)
        for (const kind of SCENARIO_KINDS) {
          const full = raw.doc(kind);
          if (full !== null) raw.set(kind, copyMembersIn(kind, full, copyFrom, id, base));
        }
      saveList([...list, { id, name: name.trim() }]);
      return id;
    },
    rename: (id, name) => {
      if (!editable || !name.trim()) return;
      saveList(list.map((s) => (s.id === id ? { ...s, name: name.trim() } : s)));
    },
    move: (id, by) => {
      const i = list.findIndex((s) => s.id === id);
      const j = i + by;
      if (!editable || i < 0 || j < 0 || j >= list.length) return;
      const next = [...list];
      [next[i], next[j]] = [next[j]!, next[i]!];
      saveList(next);
    },
    setSource: (id, run) => {
      if (!editable || !list.some((s) => s.id === id)) return;
      saveList(list.map((s) => (s.id === id ? { ...s, source: run ?? undefined } : s)));
    },
    archive: (id, archived) => {
      if (!editable) return;
      // At least one scenario stays open to show.
      if (archived && list.filter((s) => !s.archived && s.id !== id).length === 0) return;
      saveList(list.map((s) => (s.id === id ? { ...s, archived: archived || undefined } : s)));
    },
    remove: (id) => {
      if (!editable || list.length <= 1 || !list.some((s) => s.id === id)) return;
      const rest = list.filter((s) => s.id !== id);
      const nextBase = base === id ? rest[0]!.id : base;
      const remaining = rest.map((s) => s.id);
      for (const kind of SCENARIO_KINDS) {
        const full = raw.doc(kind);
        if (full === null) continue;
        const next = withoutScenarioIn(kind, full, id, base, remaining, nextBase);
        if (next !== full) raw.set(kind, next);
      }
      // A scenario left open to show: the first one, if every other was archived.
      const open = rest.some((s) => !s.archived)
        ? rest
        : rest.map((s, i) => (i === 0 ? { ...s, archived: undefined } : s));
      saveList(open, nextBase);
      if (shown === id) setSwitches((n) => n + 1);
    },
  };
  return { drawings, scenarios };
}
