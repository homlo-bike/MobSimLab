import { useI18n } from "../i18n/i18n";
import { CloseIcon } from "../shell/icons";

/** One copy the projects home started: under way, done, or failed with the reason in the app language. */
export interface CopyTask {
  /** The source project's id; one copy of a project runs at a time. */
  id: string;
  name: string;
  state: "running" | "done" | "failed";
  /** The copy, once done. */
  copyId?: string;
  copyName?: string;
  error?: string;
}

/**
 * Small cards at the bottom corner for the copies the projects home started, like a download notice: copying,
 * then done with Open, or failed with the reason. Dismiss hides a card; a copy under way goes on, and it shows in
 * the list when done. The cards are a status region, so screen readers hear each change. They sit below dialogs
 * and the phone's action sheet (z-50), which they would otherwise cover.
 */
export function CopyProgress({
  tasks,
  onOpen,
  onDismiss,
}: {
  tasks: CopyTask[];
  onOpen: (copyId: string) => void;
  onDismiss: (id: string) => void;
}) {
  const { t } = useI18n();
  // The status region is always there, so screen readers announce the first card when it appears.
  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-3 z-40 flex flex-col gap-2 md:inset-x-auto md:end-4 md:bottom-4 md:w-96"
    >
      {tasks.map((c) => (
        <div
          key={c.id}
          className={`flex items-center gap-3 rounded-xl border bg-white px-3 py-2.5 text-sm shadow-lg ${
            c.state === "failed" ? "border-red-200 text-red-800" : "border-slate-200 text-slate-800"
          }`}
        >
          {c.state === "running" && (
            <span
              aria-hidden="true"
              className="size-4 shrink-0 animate-spin rounded-full border-2 border-slate-300 border-t-slate-600 motion-reduce:animate-none"
            />
          )}
          <p className="min-w-0 flex-1 break-words">
            {c.state === "running"
              ? t("home.copying", { name: c.name })
              : c.state === "done"
                ? t("home.duplicated", { name: c.copyName ?? c.name })
                : t("home.copyFailed", { name: c.name, reason: c.error ?? "" })}
          </p>
          {c.state === "done" && c.copyId && (
            <button type="button" className="btn btn-pri min-h-9" onClick={() => onOpen(c.copyId!)}>
              {t("menu.open")}
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost min-h-9 min-w-9 px-2"
            aria-label={t("common.dismiss")}
            title={t("common.dismiss")}
            onClick={() => onDismiss(c.id)}
          >
            <CloseIcon size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}
