/** The console line of the simulation followed in the Sim Lab page, with Pause, Resume and Stop. */
import { useI18n } from "../../i18n/i18n";
import { ConsoleNotice, useMessageConsole } from "../../shell/messageConsole";
import type { SimProgress, SimulationDetail } from "./api";
import { resumes, useStepName } from "./simLabSteps";

/**
 * Purpose: the steps of the simulation followed in this page, in the console: the step it is on with Pause
 * (Resume while paused) and Stop, then whether it is complete, paused or stopped. Without the console (App
 * settings) the same line and buttons show in the panel.
 */
export function SimConsole({
  sim,
  canRun,
  onPause,
  onResume,
  onStop,
}: {
  sim: SimulationDetail | null;
  canRun: boolean;
  onPause: (r: SimulationDetail) => void;
  onResume: (r: SimulationDetail) => void;
  onStop: (r: SimulationDetail) => void;
}) {
  const { t } = useI18n();
  const { on } = useMessageConsole();
  const stepName = useStepName();
  if (!sim) return null;
  const p: SimProgress | null = sim.progress;
  const step = p ? sim.result?.steps.find((s) => s.key === p.key) : undefined;
  const going = sim.status === "queued" || sim.status === "running";
  const resumable = resumes(sim);
  const text =
    going && p && step
      ? t("simlab.step", { n: p.n, total: p.total, step: stepName(step) })
      : going
        ? t("road.status.queued")
        : sim.status === "paused"
          ? t("simlab.paused")
          : sim.status === "done"
            ? t("simlab.done")
            : sim.status === "cancelled"
              ? t("simlab.stopped")
              : sim.error
                ? t("road.failed", { error: sim.error })
                : null;
  if (!text) return null;
  // A failed simulation is already settled: it can go on, but there is nothing to stop.
  const actions =
    canRun && (going || resumable)
      ? [
          going
            ? { label: t("simlab.pause"), run: () => onPause(sim) }
            : { label: t("simlab.resume"), run: () => onResume(sim), primary: true },
          ...(sim.status === "failed" ? [] : [{ label: t("road.stop"), run: () => onStop(sim) }]),
        ]
      : [];
  const kind = sim.status === "failed" ? "error" : "system";
  if (on)
    return (
      <ConsoleNotice
        id={`simlab-${sim.id}`}
        kind={kind}
        source={t("tab.simulator")}
        text={text}
        actions={actions}
      />
    );
  if (!going && !resumable) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
      <span role="status">{text}</span>
      <span className="flex gap-2">
        {actions.map((a) => (
          <button
            key={a.label}
            type="button"
            className={`btn min-h-11 ${a.primary ? "btn-pri" : ""}`}
            onClick={a.run}
          >
            {a.label}
          </button>
        ))}
      </span>
    </div>
  );
}
