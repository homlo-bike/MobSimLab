import { useEffect, useRef, useState } from "react";
import { useMapDataWaiting } from "../geodata/mapRequests";
import { formatDateTime, useI18n } from "../i18n/i18n";
import type { DayTypeId } from "../workspace/calendar";
import { useDayTypeLabel } from "../workspace/dayTypeLabel";
import { JobProgress } from "../shell/JobProgress";
import { usePublishJob } from "../shell/jobs";
import { type CalcProgress, useCalcProgress } from "./calcProgress";
import { recallAnswer, rememberAnswer } from "./keptAnswers";
import { useMessageConsole } from "../shell/messageConsole";

/** Calculations shorter than this show no bar (results read back from the project take a moment only), ms. */
const SHOW_AFTER_MS = 400;
/** A run at least this long is remembered as how long the project's calculations take, ms. */
const REMEMBER_FROM_MS = 3_000;
/** How long the bar at the bottom says the calculations are done, ms. */
const DONE_FOR_MS = 6_000;
/** The job's name for the bar at the bottom of the project. */
const JOB_KEY = "calculations";

/** Purpose: what a project's last calculation time is kept by, among its kept answers. */
export function calcTimeKey(projectId: string): string {
  return `calculation-time\u0000${projectId}`;
}

/**
 * Purpose: whether the progress bar of the tabs' calculations shows now: some step has been under way for
 * longer than `SHOW_AFTER_MS`.
 */
export function useCalcBusy(): boolean {
  const busy = useCalcProgress().running.length > 0;
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!busy) {
      setShown(false);
      return;
    }
    const timer = setTimeout(() => setShown(true), SHOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [busy]);
  return busy && shown;
}

/**
 * Purpose: about how long the run under way still takes, from how long the project's last calculation took;
 * null when that is not known or the run already takes longer.
 * Output: seconds left, rounded up to 5 s (to whole minutes from two minutes on).
 */
export function secondsLeft(lastMs: number | null, startedAt: number, nowMs: number): number | null {
  if (!lastMs || !startedAt) return null;
  const left = (lastMs - (nowMs - startedAt)) / 1000;
  if (left <= 0) return null;
  return left >= 120 ? Math.ceil(left / 60) * 60 : Math.ceil(left / 5) * 5;
}

/** Purpose: what the progress bar says: the steps under way, the time left, and a wait for map data. */
function useCalcText(projectId: string, p: CalcProgress): { label: string; step: string } {
  const { t } = useI18n();
  // The day types by the project's weekend: Friday, not Sunday, where Friday is the rest day (Syria test, B068).
  const dayName = useDayTypeLabel();
  const waiting = useMapDataWaiting();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const busy = p.running.length > 0;
  useEffect(() => {
    if (!busy) return;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [busy]);
  const last = busy ? Number(recallAnswer(calcTimeKey(projectId)) ?? 0) || null : null;
  const left = secondsLeft(last, p.startedAt, nowMs);
  const parts = p.running.map((s) =>
    t(s.key as "results.step.railway", s.vars?.day ? { day: dayName(String(s.vars.day) as DayTypeId) } : {}),
  );
  if (waiting) parts.push(t("results.waitingMapData"));
  if (left !== null)
    parts.push(
      t("results.timeLeft", {
        time: left >= 120 ? t("results.min", { n: left / 60 }) : t("results.sec", { n: left }),
      }),
    );
  return { label: t("results.calculating"), step: parts.join(" · ") };
}

/**
 * Purpose: report the tabs' calculations to the bar at the bottom of the project, whichever tab is open, say
 * for a moment that they are done, and remember how long they took for the next time's estimate.
 * Side effects: keeps the time with the project's kept answers; says in the message console when one is done.
 */
export function useCalcJob(projectId: string): void {
  const { t } = useI18n();
  const p = useCalcProgress();
  const shown = useCalcBusy();
  const text = useCalcText(projectId, p);
  const busy = p.running.length > 0;
  const [doneAt, setDoneAt] = useState(0);
  const { post } = useMessageConsole();
  const dayName = useDayTypeLabel();
  // The steps said in the message console in this run, so each is said once as it starts.
  const said = useRef({ run: 0, steps: new Set<string>() });
  // Steps of calculations long enough for the bar (not results read back from the project in a moment).
  useEffect(() => {
    if (!p.startedAt || !shown) return;
    if (said.current.run !== p.startedAt) said.current = { run: p.startedAt, steps: new Set() };
    for (const s of p.running) {
      const text = t(
        s.key as "results.step.railway",
        s.vars?.day ? { day: dayName(String(s.vars.day) as DayTypeId) } : {},
      );
      if (said.current.steps.has(text)) continue;
      said.current.steps.add(text);
      post(
        "system",
        t("console.source.results"),
        t("console.calc.step", { job: t("console.job.calculation"), step: text }),
      );
    }
    // Each time the steps under way change.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- each time the steps under way change
  }, [p.running, p.startedAt, shown]);
  useEffect(() => {
    if (busy || !p.startedAt) return;
    // A line in the message console (App settings) that a calculation one waited for is ready, or was stopped.
    if (said.current.run === p.startedAt)
      post(
        p.cancelled ? "warning" : "system",
        t("console.source.results"),
        t(p.cancelled ? "console.run.cancelled" : "console.run.ready", { job: t("console.job.calculation") }),
      );
    const took = Date.now() - p.startedAt;
    if (took < REMEMBER_FROM_MS || p.cancelled) return;
    rememberAnswer(calcTimeKey(projectId), String(Math.round(took)));
    setDoneAt(Date.now());
    const timer = setTimeout(() => setDoneAt(0), DONE_FOR_MS);
    return () => clearTimeout(timer);
    // Once per run that ends.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per run that ends
  }, [busy, p.startedAt]);
  usePublishJob(
    shown
      ? { ...text, overall: p.total ? p.done / p.total : null }
      : doneAt && !busy
        ? { label: text.label, step: t("results.done"), overall: 1 }
        : null,
    JOB_KEY,
  );
}

/**
 * Purpose: `useCalcJob` as a part of the page, to stand inside the project's `JobsProvider` (a hook of the
 * component that renders the provider would not reach its bar). Renders nothing.
 */
export function CalcJob({ projectId }: { projectId: string }) {
  useCalcJob(projectId);
  return null;
}

/**
 * Purpose: the calculations the tabs make from the railway as one line of the message console: the step number,
 * what is being worked out now, about how long is left, and Cancel. It counts steps; the time is the last
 * calculation's.
 */
export function CalcProgressBar({ projectId, onCancel }: { projectId: string; onCancel?: () => void }) {
  const p = useCalcProgress();
  const text = useCalcText(projectId, p);
  if (!p.running.length) return null;
  return (
    <JobProgress
      label={text.label}
      step={text.step}
      index={Math.min(p.done + 1, p.total)}
      steps={p.total}
      fraction={null}
      onCancel={onCancel}
      jobKey={JOB_KEY}
    />
  );
}

/**
 * Purpose: the notice of a railway nothing was worked out from yet: Run in Sim Lab works it out, with the way there
 * for those who may run (`onOpenSimLab`).
 */
export function NotCalculatedNotice({ onOpenSimLab }: { onOpenSimLab: (() => void) | null }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-1 text-xs" data-result-state="none">
      <p role="status" className="rounded bg-amber-50 px-2 py-1 text-amber-900">
        {t(onOpenSimLab ? "results.notCalculatedRun" : "results.notCalculated")}
      </p>
      {onOpenSimLab && (
        <button type="button" className="btn min-h-9 self-start text-sm" onClick={onOpenSimLab}>
          {t("results.openSimLab")}
        </button>
      )}
    </div>
  );
}

/** Purpose: when a full simulation finished, as the notices write it (in the app's language); "–" when unknown. */
export const runTime = (finishedAt: string | null) => (finishedAt ? formatDateTime(finishedAt) : "–");

/**
 * Purpose: where the Tables tab's ridership comes from for the scenario shown: the scenario and the full simulation
 * it was taken from ("Scenario: 2030 · Ridership from the full simulation of …"), or, when the scenario has none with riders, that the formula estimates stand in, with a way to Sim Lab's
 * Run. Inputs: the scenario's name; the simulation the riders come from (null: none), with whether it is the
 * older one chosen in Sim Lab as the scenario's source; whether the scenario's
 * simulations are still being read; and the action that opens Sim Lab (absent for people who may not run).
 */
export function RunSourceNotice({
  scenario,
  run,
  loading = false,
  onRun,
}: {
  scenario: string;
  run: { finishedAt: string | null; chosen?: boolean } | null;
  loading?: boolean;
  onRun?: (() => void) | undefined;
}) {
  const { t } = useI18n();
  if (loading) return null;
  if (run)
    return (
      <p className="text-xs text-slate-600" data-run-source="run">
        {/* Where the numbers come from, as every place that shows a run's results writes it (batch 5). */}
        <span className="bidi-name">{t("simlab.tag", { name: scenario })}</span>
        {" · "}
        {t(run.chosen ? "results.fromOlderRun" : "results.fromRun", {
          when: runTime(run.finishedAt),
        })}
      </p>
    );
  return (
    <div className="flex flex-col gap-1 text-xs" data-run-source="none">
      <p role="status" className="rounded bg-amber-50 px-2 py-1 text-amber-900">
        {t("results.noRun", { scenario })}
      </p>
      {onRun && (
        <button type="button" className="btn min-h-9 self-start text-sm" onClick={onRun}>
          {t("results.openSimLab")}
        </button>
      )}
    </div>
  );
}
