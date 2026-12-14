import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useI18n } from "../i18n/i18n";

/** A long job under way, for the bar at the bottom of the project. */
export interface RunningJob {
  /** What the job is (its name). */
  label: string;
  /** What it is doing now. */
  step: string;
  /** How far the whole job is, 0 to 1, or null when it cannot say. */
  overall: number | null;
  /** Which step of how many, as "Step 2 of 5"; absent for a job of one step. */
  stepOf?: string;
  /** Stops the job; no Cancel button without it. */
  cancel?: () => void;
  /** Lets the job go on without what it waits for. */
  skip?: { label: string; run: () => void };
}

interface Store {
  set: (key: string, owner: string, job: RunningJob | null) => void;
  jobs: { key: string; job: RunningJob }[];
}

const JobsContext = createContext<Store | null>(null);

/**
 * Purpose: collect the long jobs under way in a project (imports, runs, calculations), so the bar at the bottom of
 * the page shows them whichever tab or panel is open. One job may be reported by several parts of the page under
 * the same key (the Map data panel and the project's import watcher): it is shown once.
 */
export function JobsProvider({ children }: { children: ReactNode }) {
  const [byKey, setByKey] = useState<ReadonlyMap<string, ReadonlyMap<string, RunningJob>>>(new Map());
  const set = useCallback((key: string, owner: string, job: RunningJob | null) => {
    setByKey((prev) => {
      const owners = new Map(prev.get(key) ?? []);
      if (job) owners.set(owner, job);
      else if (!owners.delete(owner)) return prev;
      const next = new Map(prev);
      if (owners.size) next.set(key, owners);
      else next.delete(key);
      return next;
    });
  }, []);
  const jobs = useMemo(
    // Of several reports of one job, the one that can stop it (the panel that runs it) wins.
    () =>
      [...byKey].map(([key, owners]) => {
        const all = [...owners.values()];
        return { key, job: all.find((j) => j.cancel || j.skip) ?? all[0]! };
      }),
    [byKey],
  );
  const store = useMemo(() => ({ set, jobs }), [set, jobs]);
  return <JobsContext.Provider value={store}>{children}</JobsContext.Provider>;
}

/** Purpose: the jobs under way, for the bottom bar; empty outside a project. */
export function useRunningJobs(): { key: string; job: RunningJob }[] {
  return useContext(JobsContext)?.jobs ?? [];
}

/**
 * Purpose: report a job under way to the bottom bar while `job` is set; it is taken off when `job` becomes null or
 * the component closes. `key` names the job, so two reports of the same job show once (default: this component).
 */
export function usePublishJob(job: RunningJob | null, key?: string): void {
  const set = useContext(JobsContext)?.set;
  const own = useId();
  const k = key ?? own;
  const label = job?.label;
  const step = job?.step;
  const overall = job?.overall;
  const stepOf = job?.stepOf;
  const skipLabel = job?.skip?.label;
  const canCancel = !!job?.cancel;
  // The buttons call the job's newest handlers, so a new handler each render does not report the job again.
  const latest = useRef(job);
  latest.current = job;
  useEffect(() => {
    if (!set) return;
    set(
      k,
      own,
      label !== undefined
        ? {
            label,
            step: step ?? "",
            overall: overall ?? null,
            ...(stepOf ? { stepOf } : {}),
            ...(canCancel ? { cancel: () => latest.current?.cancel?.() } : {}),
            ...(skipLabel ? { skip: { label: skipLabel, run: () => latest.current?.skip?.run() } } : {}),
          }
        : null,
    );
  }, [set, k, own, label, step, overall, stepOf, canCancel, skipLabel]);
  useEffect(() => {
    if (!set) return;
    return () => set(k, own, null);
  }, [set, k, own]);
}

/**
 * The long jobs under way as lines of the message console's Messages tab: each job's name, what it is doing, which
 * step, how far it is, and its Cancel and skip buttons. Renders nothing while none runs.
 */
export function JobLines() {
  const { t } = useI18n();
  const jobs = useRunningJobs();
  if (!jobs.length) return null;
  return (
    <>
      {jobs.map(({ key, job }) => (
        <li
          key={key}
          data-testid="console-job"
          className="flex flex-col gap-1 border-b border-slate-100 bg-blue-50/60 px-3 py-1.5"
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span role="status" className="min-w-0 flex-1 text-slate-800">
              <b className="font-semibold">{job.label}</b> · <span>{job.step}</span>
              {job.stepOf && (
                <span className="ms-1.5 text-xs whitespace-nowrap text-slate-500 tabular-nums">
                  {job.stepOf}
                </span>
              )}
            </span>
            {(job.skip || job.cancel) && (
              <span className="flex shrink-0 gap-1.5">
                {job.skip && (
                  <button type="button" className="btn min-h-7 px-2 py-0 text-xs" onClick={job.skip.run}>
                    {job.skip.label}
                  </button>
                )}
                {job.cancel && (
                  <button type="button" className="btn min-h-7 px-2 py-0 text-xs" onClick={job.cancel}>
                    {t("job.cancel")}
                  </button>
                )}
              </span>
            )}
          </div>
          <div
            role="progressbar"
            aria-label={job.label}
            aria-valuemin={0}
            aria-valuemax={100}
            {...(job.overall !== null ? { "aria-valuenow": Math.round(job.overall * 100) } : {})}
            aria-valuetext={job.stepOf ? `${job.stepOf}: ${job.step}` : job.step}
            className="relative h-1.5 overflow-hidden rounded-full bg-slate-200"
          >
            {job.overall !== null ? (
              <div
                className="absolute inset-y-0 start-0 rounded-full bg-blue-700 transition-[width] duration-300"
                style={{ width: `${job.overall * 100}%` }}
              />
            ) : (
              <div
                className="job-sweep absolute inset-y-0 w-1/4 rounded-full bg-blue-400/70"
                aria-hidden="true"
              />
            )}
          </div>
        </li>
      ))}
    </>
  );
}
