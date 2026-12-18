import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";
import { useLiveChange } from "../collab/live";
import { get } from "../session/api";
import { useRunningJobs } from "../shell/jobs";
import { useMessageConsole } from "../shell/messageConsole";

/**
 * How often the project's runs on the server are read while one runs (or a panel of the page shows a job), and
 * while none does. Nothing is read while the page is in the background and nothing runs (Syria test, bug 16).
 */
const BUSY_MS = 3_000;
const IDLE_MS = 60_000;
/** How often runs under way are asked for while the live connection pings each change (useLiveChange). */
const BUSY_LIVE_MS = 30_000;
/** Progress is said each time a run is this much further, as a share of the whole. */
const PROGRESS_STEP = 0.25;

type Status = "queued" | "running" | "done" | "failed" | "cancelled";

/** One run of the project's list (apps/api/src/simulation/runs.service.ts). */
interface Run {
  id: string;
  kind: string;
  status: Status;
  error: string | null;
}

/** What the worker said last about a run under way: its step and, for some steps, how far it is. */
interface Progress {
  step?: string;
  done?: number;
  of?: number;
  n?: number;
  total?: number;
  t?: number;
  begin?: number;
  end?: number;
}

const KIND: Record<string, MessageKey> = {
  capacity: "console.run.capacity",
  sweep: "console.run.sweep",
  road: "console.run.road",
  calendar: "console.run.calendar",
  demand: "console.run.demand",
  line_design: "console.run.lineDesign",
};

/** Purpose: how far a run under way is, 0 to 1, from what the worker said; null when it cannot say. */
export function runShare(p: Progress | null | undefined): number | null {
  if (!p) return null;
  const share = (a: unknown, b: unknown) =>
    typeof a === "number" && typeof b === "number" && b > 0 ? Math.min(1, Math.max(0, a / b)) : null;
  return (
    share(p.done, p.of) ??
    share(p.n, p.total) ??
    (typeof p.t === "number" && typeof p.begin === "number"
      ? share(p.t - p.begin, (p.end ?? 0) - p.begin)
      : null)
  );
}

/** What the watcher remembers of a run between two reads. */
interface Seen {
  kind: string;
  status: Status;
  /** The last share said, in steps of PROGRESS_STEP. */
  said: number;
}

/**
 * Purpose: say in the message console what happens to the project's calculations on the server, whoever started
 * them (a member, an agent): when one is queued or starts, how far it is, when it is ready, failed or was
 * cancelled, and when it is deleted. Renders nothing; reads nothing while the console is off.
 * Inputs: the project.
 */
export function RunsWatcher({ projectId }: { projectId: string }) {
  const { on } = useMessageConsole();
  return on ? <Watch projectId={projectId} /> : null;
}

function Watch({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const { post } = useMessageConsole();
  const pageJob = useRunningJobs().length > 0;
  const [runs, setRuns] = useState<{
    list: Run[];
    progress: Map<string, Progress | null>;
    /** The read failed: nothing is learnt from it. */
    failed?: boolean;
  } | null>(null);
  const seen = useRef<Map<string, Seen> | null>(null);
  const busy = Boolean(runs?.list.some((r) => r.status === "queued" || r.status === "running")) || pageJob;

  // Each answer from the server: what changed since the last one.
  useEffect(() => {
    if (!runs || runs.failed) return;
    const before = seen.current;
    const now = new Map<string, Seen>();
    const source = t("console.source.calculations");
    const name = (kind: string) => t(KIND[kind] ?? "console.job.calculation");
    for (const r of runs.list) {
      const was = before?.get(r.id);
      const job = name(r.kind);
      const share = r.status === "running" ? runShare(runs.progress.get(r.id)) : null;
      const step = share === null ? 0 : Math.floor(share / PROGRESS_STEP) * PROGRESS_STEP;
      now.set(r.id, { kind: r.kind, status: r.status, said: Math.max(step, was?.said ?? 0) });
      // The first read only learns what there is: those runs were not seen to change.
      if (!before) continue;
      if (!was || was.status !== r.status) {
        if (r.status === "queued") post("system", source, t("console.run.queued", { job }));
        else if (r.status === "running") post("system", source, t("console.run.running", { job }));
        else if (r.status === "done") post("system", source, t("console.run.ready", { job }));
        else if (r.status === "failed")
          post("error", source, t("console.job.failed", { job, error: r.error ?? "" }));
        else if (r.status === "cancelled") post("warning", source, t("console.run.cancelled", { job }));
      }
      if (r.status === "running" && step > 0 && step < 1 && step > (was?.said ?? 0))
        post("system", source, t("console.run.progress", { job, percent: Math.round(step * 100) }));
    }
    for (const [id, was] of before ?? []) {
      if (!now.has(id)) post("system", source, t("console.run.deleted", { job: name(was.kind) }));
    }
    seen.current = now;
    // Once per answer from the server.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per answer from the server
  }, [runs]);

  // The server pings each change of the project's runs: read at once then, and ask on its own only now and again.
  const change = useLiveChange("runs");
  const handled = useRef(change.pings);
  // A ping not yet answered with a read (kept over effects that run again before the read starts).
  const owed = useRef(false);
  useEffect(() => {
    let live = true;
    if (change.pings !== handled.current) owed.current = true;
    handled.current = change.pings;
    const pinged = owed.current;
    const base = `/api/projects/${encodeURIComponent(projectId)}/simulation-runs`;
    const read = async () => {
      const list = (await get<{ runs?: Run[] }>(base)).runs ?? [];
      const progress = new Map<string, Progress | null>();
      // How far each run under way is: only those, so an idle project costs one request.
      await Promise.all(
        list
          .filter((r) => r.status === "running")
          .map((r) =>
            get<{ run: { progress: Progress | null } }>(`${base}/${encodeURIComponent(r.id)}`).then(
              (d) => progress.set(r.id, d.run.progress),
              () => progress.set(r.id, null),
            ),
          ),
      );
      return { list, progress };
    };
    const timer = setTimeout(
      () => {
        // In the background and nothing running: look again later, without asking the server.
        if (!pinged && runs !== null && !busy && typeof document !== "undefined" && document.hidden)
          return setRuns({ ...runs });
        owed.current = false;
        read().then(
          (r) => live && setRuns(r),
          // Not allowed, or offline for a moment: keep what there was and look again later.
          () =>
            live && setRuns({ list: runs?.list ?? [], progress: runs?.progress ?? new Map(), failed: true }),
        );
      },
      runs === null || pinged ? 0 : busy ? (change.up ? BUSY_LIVE_MS : BUSY_MS) : IDLE_MS,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [projectId, runs, busy, change.pings, change.up]);
  return null;
}
