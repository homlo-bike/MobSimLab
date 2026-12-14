import { useI18n } from "../i18n/i18n";
import { usePublishJob } from "./jobs";

/**
 * A long job under way, shown as a line of the message console's Messages tab: what it is doing now, a bar
 * (filled as far as the step is when that is known, moving otherwise), the step number, and Cancel. An optional
 * second button lets the job go on without what it waits for. With the console off it shows nowhere. Renders
 * nothing where it stands; the line stays while something else reports the job under the same `jobKey`.
 */
export function JobProgress({
  label,
  step,
  index,
  steps,
  fraction,
  onCancel,
  skipLabel,
  onSkip,
  jobKey,
}: {
  /** The job's name, for screen readers. */
  label: string;
  step: string;
  /** This step's number, from 1, of `steps`. */
  index: number;
  steps: number;
  /** How far this step is, 0 to 1, or null when it cannot say. */
  fraction: number | null;
  /** Stops the job; no Cancel button without it (a reader who may not stop it). */
  onCancel?: () => void;
  skipLabel?: string;
  onSkip?: () => void;
  /** Names the job for the bottom bar, so another report of it (the project's import watcher) shows once. */
  jobKey?: string;
}) {
  const { t } = useI18n();
  // The whole job: the steps done, plus as far as this one is (half way when it cannot say).
  const overall = Math.min(1, Math.max(0, (index - 1 + (fraction ?? 0.5)) / Math.max(steps, 1)));
  usePublishJob(
    {
      label,
      step,
      overall: fraction === null && steps <= 1 ? null : overall,
      ...(steps > 1 ? { stepOf: t("job.stepOf", { step: index, steps }) } : {}),
      ...(onCancel ? { cancel: onCancel } : {}),
      ...(skipLabel && onSkip ? { skip: { label: skipLabel, run: onSkip } } : {}),
    },
    jobKey,
  );
  return null;
}

/**
 * Purpose: a job of one step under way (a model being worked out, data loading) as a line of the message console,
 * while `step` is set: the job's name, what it is doing, and a moving bar. Renders nothing.
 */
export function ConsoleBusy({
  label,
  step,
  onCancel,
}: {
  label: string;
  step: string | null | undefined;
  onCancel?: () => void;
}) {
  usePublishJob(step ? { label, step, overall: null, ...(onCancel ? { cancel: onCancel } : {}) } : null);
  return null;
}
