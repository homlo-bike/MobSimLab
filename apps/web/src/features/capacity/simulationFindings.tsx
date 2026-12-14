import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import type { MessageKey } from "../../i18n/en";
import type { ProblemKind } from "../road-sim/movementChecks";
import type { LonLat } from "../street-lines/types";
import type { ReplayProblem } from "./replayFixes";

/** The text of each kind of problem. */
export const PROBLEM_TEXT: Record<ProblemKind, MessageKey> = {
  teleport: "capacity.replayCheck.teleport",
  offPath: "capacity.replayCheck.offPath",
  tooFast: "capacity.replayCheck.tooFast",
  collision: "capacity.replayCheck.collision",
  appears: "capacity.replayCheck.appears",
  vanishes: "capacity.replayCheck.vanishes",
};

/** Purpose: a time of day as hh:mm:ss. */
export function clockTime(t: number): string {
  const s = Math.max(0, Math.round(t));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]
    .map((x) => String(x).padStart(2, "0"))
    .join(":");
}

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** Purpose: what a problem the replay's checks found says: the vehicle and the time. */
export function problemText(p: ReplayProblem, t: Translate): string {
  return t(PROBLEM_TEXT[p.kind], { vehicle: p.vehicle, time: clockTime(p.t) });
}

/** One finding of the simulation as a planned line's own checks show it. */
export interface PlanFinding {
  text: string;
  /** Where it comes from (the replay) and whether the replay still shows it. */
  detail: string;
  at: LonLat | null;
}

/**
 * Purpose: the simulation's findings about one planned line (or, with a prefix ending in ":", every line of a
 * kind, such as "rail:"), as warnings for the plan: the plan overlooked them, whether or not the replay could
 * hide them.
 * Inputs: the findings, which line ("street:<id>", "rail:<id>") or prefix, the translation.
 */
export function planFindings(problems: readonly ReplayProblem[], line: string, t: Translate): PlanFinding[] {
  const mine = (key: string) => (line.endsWith(":") ? key.startsWith(line) : key === line);
  return problems
    .filter((p) => p.plan?.some(mine))
    .map((p) => ({
      text: problemText(p, t),
      detail: `${t("capacity.replay.title")} · ${t(p.fixed ? "capacity.replayCheck.fixed" : "capacity.replayCheck.notFixed")}`,
      at: p.at,
    }));
}

interface Store {
  findings: readonly ReplayProblem[];
  set: (problems: readonly ReplayProblem[]) => void;
}

const FindingsContext = createContext<Store>({ findings: [], set: () => {} });

/**
 * Purpose: keep what the checks found in the last replay made in the project, so the lines and timetables it
 * comes from can show it too (it stays when the replay's tab closes, and a new replay replaces it).
 */
export function SimulationFindingsProvider({ children }: { children: ReactNode }) {
  const [findings, set] = useState<readonly ReplayProblem[]>([]);
  const value = useMemo(() => ({ findings, set }), [findings]);
  return <FindingsContext.Provider value={value}>{children}</FindingsContext.Provider>;
}

/** Purpose: the findings of the last replay made in the project (none outside a provider). */
export function useSimulationFindings(): readonly ReplayProblem[] {
  return useContext(FindingsContext).findings;
}

/** Purpose: the setter a replay hands its findings to (does nothing outside a provider). */
export function useSetSimulationFindings(): (problems: readonly ReplayProblem[]) => void {
  return useContext(FindingsContext).set;
}
