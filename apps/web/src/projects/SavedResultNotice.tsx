import { useId } from "react";
import { useI18n } from "../i18n/i18n";
import { useConsoleMessage, useConsoleNotice } from "../shell/messageConsole";

/** Whether a saved result matches what it depends on now. */
export type ResultState = "current" | "stale";

interface Props {
  /** "current": the result matches its inputs; "stale": an input changed since it was worked out. */
  state: ResultState;
  /** When it was worked out (ISO time), when known. */
  computedAt?: string | null;
  /** Works the result out again; absent for people who may not change the project. */
  onRecalculate?: (() => void) | null;
  /** A recalculation is under way. */
  busy?: boolean;
  /** Why saving the result failed. */
  error?: string | null;
}

/**
 * Purpose: one line under a calculated result saved with the project: when it was worked out. That it is out of
 * date (with Recalculate when the planner may change the project) and that saving it failed are lines in the
 * message console.
 */
export function SavedResultNotice({
  state,
  computedAt = null,
  onRecalculate = null,
  busy = false,
  error = null,
}: Props) {
  const { t } = useI18n();
  const key = useId();
  const when = computedAt ? new Date(computedAt).toLocaleString() : null;
  const stale = when ? t("results.staleAt", { when }) : t("results.stale");
  useConsoleNotice(
    `saved-result${key}`,
    "warning",
    t("console.source.results"),
    state === "stale" ? stale : null,
    onRecalculate && !busy ? [{ label: t("results.recalculate"), run: onRecalculate, primary: true }] : [],
  );
  useConsoleMessage("error", t("console.source.results"), error ? t("results.saveFailed", { error }) : null);
  if (state === "stale") return null;
  return (
    <p className="text-xs text-slate-600" data-result-state={state}>
      {when ? t("results.savedAt", { when }) : t("results.saved")}
    </p>
  );
}
