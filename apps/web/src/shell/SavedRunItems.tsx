import type { ReactNode } from "react";
import { useI18n } from "../i18n/i18n";

/** The colours of a run's status tag, the same in every tool. */
export const RUN_STATUS_TONE: Record<"queued" | "running" | "done" | "failed" | "cancelled", string> = {
  queued: "bg-slate-100 text-slate-700 border-slate-300",
  running: "bg-blue-50 text-blue-800 border-blue-200",
  done: "bg-emerald-50 text-emerald-800 border-emerald-200",
  failed: "bg-red-50 text-red-800 border-red-200",
  cancelled: "bg-amber-50 text-amber-900 border-amber-200",
};

/** What the list needs to know of a saved run. */
interface Run {
  id: string;
  status: string;
  createdAt: string;
  createdBy: { displayName: string | null } | null;
}

/**
 * Purpose: the saved runs of a tool as a list of buttons: each with its title, a status tag and who saved it
 * when; the open one is marked. Used by the capacity check, the road simulation and the calendar run.
 * Inputs: the runs (newest first as the server gives them), the open run's id, the title and the status text
 * of a run, the colour classes per status, how a time is written, and what opens a run.
 */
export function SavedRunItems<R extends Run>({
  runs,
  viewingId,
  title,
  statusText,
  tone,
  when,
  open,
  badge,
  after,
}: {
  runs: readonly R[];
  viewingId: string | undefined;
  title: (run: R) => ReactNode;
  statusText: (run: R) => string;
  tone: Record<string, string>;
  when: (iso: string) => string;
  open: (run: R) => void;
  /** Something to show before a run's status, such as its open comment threads. */
  badge?: (run: R) => ReactNode;
  /** Something to show under a run's button, such as a control of its own. */
  after?: (run: R) => ReactNode;
}) {
  const { t } = useI18n();
  return (
    <ul className="space-y-1.5">
      {runs.map((r) => (
        <li key={r.id}>
          <button
            type="button"
            aria-current={viewingId === r.id ? "true" : undefined}
            className={`w-full rounded-[10px] border px-3 py-2 text-left text-sm hover:bg-slate-50 ${
              viewingId === r.id ? "border-blue-400 bg-blue-50" : "border-slate-200 bg-white"
            }`}
            onClick={() => open(r)}
          >
            <span className="flex items-center justify-between gap-2">
              <span className="font-medium">{title(r)}</span>
              {badge?.(r)}
              <span className={`tag border ${tone[r.status] ?? ""}`}>{statusText(r)}</span>
            </span>
            <span className="block text-xs text-slate-500">
              {t("capacity.savedBy", {
                who: r.createdBy?.displayName ?? t("capacity.someone"),
                when: when(r.createdAt),
              })}
            </span>
          </button>
          {after?.(r)}
        </li>
      ))}
    </ul>
  );
}
