import { useI18n } from "../i18n/i18n";
import { ParamField } from "./Parameters";
import { LIBRARY_PARAMS, type PreferencesDoc } from "./preferences";

/** The settings of the Sim Lab's tests, by their key in the assumption library (capacity/projectSettings.ts). */
const TEST_SETTINGS = [
  "stability.runs",
  "stability.delayed_share",
  "stability.primary_delay_mean_s",
  "stability.primary_delay_max_s",
  "capacity.occupancy_limit_share",
  "timetable.min_buffer_s",
  "recording.late_threshold_s",
] as const;

/**
 * Purpose: Project preferences → Simulation: the settings the Sim Lab's simulations run with (runs with random
 * delays, how late trips start, the recommended limit, the buffer between trains, when a trip is late), each with
 * the library's value beside it. The same values show under All parameters.
 */
export function SimulationSection({
  preferences,
  editable,
  onPreferences,
}: {
  preferences: PreferencesDoc | null;
  editable: boolean;
  onPreferences: (doc: PreferencesDoc) => void;
}) {
  const { t } = useI18n();
  const params = TEST_SETTINGS.flatMap((key) => LIBRARY_PARAMS.filter((p) => p.id === key));
  return (
    <section
      aria-labelledby="pp-simulation"
      className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 md:p-6"
    >
      <h2 id="pp-simulation" className="caps m-0">
        {t("simlab.prefs.title")}
      </h2>
      <div className="mt-2 flex flex-col">
        {params.map((p) => (
          <ParamField
            key={p.id}
            param={p}
            mode="*"
            preferences={preferences}
            editable={editable}
            onPreferences={onPreferences}
          />
        ))}
      </div>
      {!editable && <p className="mt-3 text-sm text-slate-500">{t("prefs.readOnly")}</p>}
    </section>
  );
}
