/**
 * The steps of the long calculations a project's tabs make from its railway (building it, planning each day
 * type's timetable, the costs, the travel times for the benefits), counted as they start and end, so the page
 * can show one progress bar for all of them (projects/CalcProgress.tsx). The steps of one run are counted
 * together: a step that starts while others are under way joins them; once every step has ended, the next step
 * starts a new count.
 */
import { useSyncExternalStore } from "react";

/** One step: its message key (i18n `results.step.*`) and what the message names. */
export interface CalcStep {
  key: string;
  vars?: Record<string, string>;
  /** Stops the step's work, when it can be stopped. */
  cancel?: () => void;
}

/** How far the calculations are. */
export interface CalcProgress {
  /** Steps ended (also those that failed). */
  done: number;
  /** Steps started in this run. */
  total: number;
  /** The steps under way, in the order they started. */
  running: CalcStep[];
  /** When the run started (ms since the epoch); 0 before the first. */
  startedAt: number;
  /** The run was cancelled (its time says nothing about how long a calculation takes). */
  cancelled: boolean;
}

const IDLE: CalcProgress = { done: 0, total: 0, running: [], startedAt: 0, cancelled: false };
let now: CalcProgress = IDLE;
const listeners = new Set<() => void>();
/** Work already counted: asked for by several parts of the page, it is one step. */
let counted = new WeakSet<Promise<unknown>>();

function set(next: CalcProgress) {
  now = next;
  listeners.forEach((f) => f());
}

/**
 * Purpose: count a step of a long calculation for the page's progress bar.
 * Inputs: the step's message key; the work (counted once, however often it is passed); what the message names;
 * and how to stop the work. Output: the work's own answer or failure.
 */
export function trackStep<T>(
  key: string,
  work: Promise<T>,
  vars?: Record<string, string>,
  cancel?: () => void,
): Promise<T> {
  if (counted.has(work)) return work;
  counted.add(work);
  const step: CalcStep = { key, vars, cancel };
  // Every earlier step has ended: this one starts a new run.
  const base = now.running.length ? now : { ...IDLE, startedAt: Date.now() };
  set({ ...base, total: base.total + 1, running: [...base.running, step] });
  const end = () => {
    if (!now.running.includes(step)) return;
    set({ ...now, done: now.done + 1, running: now.running.filter((s) => s !== step) });
  };
  work.then(end, end);
  return work;
}

/**
 * Purpose: stop the calculations under way: every step that can be stopped is, and the run ends for the page
 * (steps that cannot be stopped finish unseen). Side effects: ends workers.
 */
export function cancelCalculations() {
  const steps = now.running;
  if (!steps.length) return;
  set({ ...now, done: now.total, running: [], cancelled: true });
  for (const s of steps) s.cancel?.();
}

/** Purpose: how far the calculations are; `running` is empty when none is under way. */
export function useCalcProgress(): CalcProgress {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => now,
  );
}

/** Purpose: forget every step (tests). */
export function forgetCalcProgress() {
  counted = new WeakSet();
  set(IDLE);
}

/** Purpose: whether the last calculation was cancelled (work that ends with it then fails for that reason). */
export const calculationsCancelled = () => now.cancelled;
