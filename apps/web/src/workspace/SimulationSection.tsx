import { useId, useState } from "react";
import { useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/en";
import { WALKING_SETTINGS } from "../features/journey-planner/projectSettings";
import { ParamField } from "./Parameters";
import { LIBRARY_PARAMS, paramNumber, type PreferencesDoc, prefValue, withPref } from "./preferences";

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
 * the library's value beside it. The same values show under All parameters. Then the journey planner's walking
 * and changing settings.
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
      <h3 className="mt-5 text-sm font-semibold">{t("jp.walking")}</h3>
      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {WALKING_SETTINGS.map(([field, key, label, fallback, step]) => (
          <WalkField
            key={field}
            prefKey={key}
            label={label}
            fallback={fallback ?? paramNumber(key, undefined)}
            step={step}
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

/** Purpose: one walking or changing setting of the journey planner: the project's value, else the planner's own. */
function WalkField({
  prefKey,
  label,
  fallback,
  step,
  preferences,
  editable,
  onPreferences,
}: {
  prefKey: string;
  label: MessageKey;
  fallback: number;
  step: number;
  preferences: PreferencesDoc | null;
  editable: boolean;
  onPreferences: (doc: PreferencesDoc) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  // What the planner is typing; the saved value shows again once the field is left.
  const [text, setText] = useState<string | null>(null);
  const shown = prefValue(preferences, prefKey) ?? fallback;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm text-slate-600">
        {t(label)}
      </label>
      <div className="field w-28">
        <input
          id={id}
          type="number"
          inputMode="decimal"
          min={0}
          step={step}
          disabled={!editable}
          value={text ?? String(shown)}
          onChange={(e) => {
            setText(e.target.value);
            const n = Number(e.target.value.replace(",", "."));
            if (e.target.value.trim() && Number.isFinite(n) && n > 0)
              onPreferences(withPref(preferences, prefKey, Math.abs(n - fallback) < 1e-9 ? null : n));
          }}
          onBlur={() => setText(null)}
          dir="ltr"
          className="text-end"
        />
      </div>
    </div>
  );
}
