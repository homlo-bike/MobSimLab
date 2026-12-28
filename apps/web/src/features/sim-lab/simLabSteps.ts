/**
 * The names the Sim Lab gives a simulation's steps and statuses, shared by the console line of the followed run
 * and the panel of an opened run.
 */
import { useI18n } from "../../i18n/i18n";
import { clock } from "../journey-planner/format";
import { PERIODS } from "../capacity/loadPlans";
import { RUN_STATUS_TONE } from "../../shell/SavedRunItems";
import { useDayTypeLabel } from "../../workspace/dayTypeLabel";
import type { DayTypeId } from "../../workspace/calendar";
import type { SimStep, SimulationDetail } from "./api";

/** The colours of each status, with paused. */
export const STATUS_TONE: Record<string, string> = {
  ...RUN_STATUS_TONE,
  paused: "bg-amber-50 text-amber-900 border-amber-200",
};

/** Purpose: a window of the day as "07:00–09:00". */
export const span = (w: { from_s: number; to_s: number }) => `${clock(w.from_s)}–${clock(w.to_s)}`;

/** Purpose: the name of a step, as the console shows it. */
export function useStepName() {
  const { t } = useI18n();
  const dayLabel = useDayTypeLabel();
  const windowLabel = (id: string | undefined, w: { from_s?: number; to_s?: number }) =>
    id && id !== "test" && PERIODS.some((p) => p.id === id)
      ? t(`capacity.period.${id as (typeof PERIODS)[number]["id"]}`)
      : span({ from_s: w.from_s ?? 0, to_s: w.to_s ?? 0 });
  return (step: SimStep) =>
    step.kind === "ridership"
      ? t("simlab.step.ridership")
      : step.kind === "calendar"
        ? t("simlab.step.calendar")
        : step.kind === "movement"
          ? t("simlab.step.movement", { day: dayLabel((step.day_type ?? "weekday") as DayTypeId) })
          : step.kind === "capacity"
            ? t("simlab.step.capacity", { period: windowLabel(step.period, step) })
            : step.kind === "ferry"
              ? t("simlab.step.ferry", { period: windowLabel(step.period, step) })
              : t("simlab.step.road", { peak: windowLabel(step.peak, step) });
}

/**
 * Purpose: whether a simulation can go on with Resume: it is paused, or it failed in a step and kept the steps
 * done before it (the step runs again, for instance once the problem is fixed).
 */
export function resumes(sim: SimulationDetail): boolean {
  return sim.status === "paused" || (sim.status === "failed" && Boolean(sim.result?.failed_step));
}
