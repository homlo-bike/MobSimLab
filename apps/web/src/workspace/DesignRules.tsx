import { type InputHTMLAttributes, type ReactNode, useId, useRef, useState } from "react";
import { useI18n } from "../i18n/i18n";
import { RAIL_MODES } from "../features/railways/modes";
import { MODES as STREET_MODES } from "../features/street-lines/modes";
import { spacingGuidance } from "../features/walk/model";
import { SPACING_PREF } from "../features/walk/spacingChecks";
import {
  DESIGN_RULES,
  type DesignRule,
  type PreferencesDoc,
  prefValue,
  rulePrefId,
  withPref,
} from "./preferences";
import { ReasonField } from "./ReasonField";
import type { MessageKey } from "../i18n/messages";
import {
  CHECK_SETTINGS,
  type CheckRule,
  type CheckSetting,
  checkSettingsFrom,
  libraryMode,
  rulesForModes,
  withCheckSetting,
} from "./checkRules";
import { CUSTOM_MEASURES, type CustomRule, customRulesFrom, withCustomRules } from "./customRules";

const num = (v: number) => String(Number(v.toPrecision(6)));

/**
 * Purpose: the design rules of the railway design tool per rail mode (curve radii, gradient, platforms…), with
 * the assumption library's value beside each and a way back to it. The railway editor checks drawings against
 * the project's values.
 */
export function DesignRulesSection({
  projectModes,
  preferences,
  editable,
  onPreferences,
}: {
  projectModes: readonly string[];
  preferences: PreferencesDoc | null;
  editable: boolean;
  onPreferences: (doc: PreferencesDoc) => void;
}) {
  const { t } = useI18n();
  const modeId = useId();
  // Only the modes the project uses: the rules of the others are hidden.
  const own = projectModes.map(libraryMode).filter((m) => RAIL_MODES.some((r) => r.id === m));
  const [picked, setMode] = useState<string>(own[0] ?? "tram");
  const mode = own.includes(picked) ? picked : (own[0] ?? picked);
  const checkRules = rulesForModes(projectModes);
  const settings = checkSettingsFrom(preferences);
  const changed = (m: string) =>
    DESIGN_RULES.filter((r) => {
      const id = rulePrefId(r, m);
      return id !== null && prefValue(preferences, id) !== undefined;
    }).length;
  return (
    <section
      aria-labelledby="pp-rules"
      className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 md:p-6"
    >
      <h2 id="pp-rules" className="caps m-0">
        {t("prefs.rulesTitle")}
      </h2>
      {checkRules.length > 0 && (
        <>
          <h3 className="mt-4 mb-0 font-semibold">{t("prefs.checksTitle")}</h3>
          <p className="mt-1 mb-1 text-sm text-slate-600">{t("prefs.checksIntro")}</p>
          <div className="flex flex-col">
            {checkRules.map((rule) => (
              <CheckRuleField
                key={rule.id}
                rule={rule}
                setting={settings[rule.id] ?? null}
                editable={editable}
                onChange={(v) => onPreferences(withCheckSetting(preferences, rule.id, v))}
              >
                {rule.id === "stop_spacing" && (
                  <SpacingFields
                    modes={projectModes.map(libraryMode)}
                    preferences={preferences}
                    editable={editable}
                    onPreferences={onPreferences}
                  />
                )}
              </CheckRuleField>
            ))}
          </div>
        </>
      )}
      {own.length === 0 ? (
        <p className="mt-4 text-sm text-slate-600">{t("prefs.rulesNoRailMode")}</p>
      ) : (
        <>
          <p className="mt-4 text-sm text-slate-600">{t("prefs.rulesIntro")}</p>
          <label className="mt-4 mb-1.5 block font-semibold" htmlFor={modeId}>
            {t("prefs.rulesMode")}
          </label>
          <div className="field">
            <select id={modeId} value={mode} onChange={(e) => setMode(e.target.value)}>
              {RAIL_MODES.filter((r) => own.includes(r.id)).map((r) => {
                const n = changed(r.id);
                return (
                  <option key={r.id} value={r.id}>
                    {t(r.label)}
                    {n ? ` · ${t("prefs.rulesChanged", { count: n })}` : ""}
                  </option>
                );
              })}
            </select>
          </div>
          {[DESIGN_RULES.filter((r) => r.engine), DESIGN_RULES.filter((r) => !r.engine)].map((rules, i) => (
            <div key={i} className="mt-2 flex flex-col">
              {i === 1 && (
                <>
                  <h3 className="mt-4 mb-0 font-semibold">{t("prefs.accessTitle")}</h3>
                  <p className="mt-1 mb-1 text-sm text-slate-600">{t("prefs.accessIntro")}</p>
                </>
              )}
              {rules.map((rule) => (
                <RuleField
                  key={`${mode}-${rule.field}`}
                  rule={rule}
                  mode={mode}
                  value={prefValue(preferences, rulePrefId(rule, mode) ?? "")}
                  inherited={rule.modes[mode] ? prefValue(preferences, rule.modes[mode].key) : undefined}
                  editable={editable}
                  onChange={(v) => {
                    const id = rulePrefId(rule, mode);
                    if (id) onPreferences(withPref(preferences, id, v));
                  }}
                  reason={
                    <ReasonField
                      valueId={rulePrefId(rule, mode) ?? ""}
                      preferences={preferences}
                      editable={editable}
                      onPreferences={onPreferences}
                    />
                  }
                />
              ))}
            </div>
          ))}
        </>
      )}
      {!editable && <p className="mt-3 text-sm text-slate-500">{t("prefs.readOnly")}</p>}
    </section>
  );
}

/** Message keys of the check settings, "as found" first. */
const SETTING_LABEL: Record<CheckSetting | "found", MessageKey> = {
  found: "prefs.checkAsFound",
  off: "prefs.checkOff",
  error: "severity.error",
  warning: "severity.warning",
  info: "prefs.checkRecommendation",
};

/**
 * Purpose: one check rule of the project's modes: its guideline, and whether Checks shows its findings as the tool
 * finds them, always as errors, warnings or recommendations, or not at all. `onChange(null)`: as found.
 */
function CheckRuleField({
  rule,
  setting,
  editable,
  onChange,
  children,
}: {
  rule: CheckRule;
  setting: CheckSetting | null;
  editable: boolean;
  onChange: (v: CheckSetting | null) => void;
  /** The rule's own values, below it. */
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const id = useId();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 py-3 first:border-t-0">
      <div className="min-w-48 flex-1">
        <label htmlFor={id} className="block font-semibold">
          {t(`checkRule.${rule.id}` as MessageKey)}
        </label>
        <span className="block text-sm text-slate-500">{rule.cite}</span>
      </div>
      <div className="field w-56">
        <select
          id={id}
          value={setting ?? "found"}
          disabled={!editable}
          onChange={(e) => onChange(e.target.value === "found" ? null : (e.target.value as CheckSetting))}
        >
          {(["found", ...CHECK_SETTINGS] as const).map((v) => (
            <option key={v} value={v}>
              {t(SETTING_LABEL[v])}
            </option>
          ))}
        </select>
      </div>
      {children}
    </div>
  );
}

/** Message keys of every mode's name, street and rail. */
const MODE_LABEL: Record<string, MessageKey> = {
  ...Object.fromEntries(Object.entries(STREET_MODES).map(([id, m]) => [id, m.label])),
  ...Object.fromEntries(RAIL_MODES.map((m) => [m.id, m.label])),
};

/**
 * Purpose: the stop spacing range of each mode the project uses: the shortest and longest distance between
 * consecutive stops before Checks flags them, with the library's range beside them and a way back to it.
 */
function SpacingFields({
  modes,
  preferences,
  editable,
  onPreferences,
}: {
  modes: readonly string[];
  preferences: PreferencesDoc | null;
  editable: boolean;
  onPreferences: (doc: PreferencesDoc) => void;
}) {
  const { t } = useI18n();
  const shown = [...new Set(modes)].filter((m) => spacingGuidance(m) && MODE_LABEL[m]);
  return (
    <div className="flex w-full flex-col gap-1">
      {shown.map((m) => {
        const [low, , high] = spacingGuidance(m)!;
        const ids = [`${SPACING_PREF.min}.${m}`, `${SPACING_PREF.max}.${m}`] as const;
        const own = ids.map((id) => prefValue(preferences, id));
        return (
          <div key={m} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span className="min-w-32">{t(MODE_LABEL[m]!)}</span>
            {ids.map((id, k) => (
              <SpacingInput
                key={id}
                label={`${t(MODE_LABEL[m]!)}: ${t(k === 0 ? "prefs.spacingMin" : "prefs.spacingMax")}`}
                value={own[k] ?? (k === 0 ? low : high)}
                editable={editable}
                onChange={(v) => onPreferences(withPref(preferences, id, v))}
              />
            ))}
            <span className="text-slate-600">m</span>
            <span className="text-slate-500">
              {t("prefs.spacingLibrary", { low: num(low), high: num(high) })}
            </span>
            {editable && (own[0] !== undefined || own[1] !== undefined) && (
              <button
                type="button"
                className="min-h-10 text-blue-700 underline"
                onClick={() => onPreferences(withPref(withPref(preferences, ids[0], null), ids[1], null))}
              >
                {t("prefs.delayReset")}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Purpose: one number of a stop spacing range; a blank or invalid entry is not saved. */
function SpacingInput({
  label,
  value,
  editable,
  onChange,
}: {
  label: string;
  value: number;
  editable: boolean;
  onChange: (v: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <div className="field w-24">
      <input
        type="number"
        inputMode="decimal"
        min={0}
        step="any"
        aria-label={label}
        disabled={!editable}
        value={text ?? num(value)}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value.replace(",", "."));
          if (e.target.value.trim() !== "" && Number.isFinite(n) && n > 0) onChange(n);
        }}
        onBlur={() => setText(null)}
        className="text-end"
      />
    </div>
  );
}

/**
 * Purpose: one design rule's value for a mode, with the library's value and range beside it.
 * `value` undefined means the library's applies; `onChange(null)` returns to it.
 */
function RuleField({
  rule,
  mode,
  value,
  inherited,
  editable,
  onChange,
  reason,
}: {
  rule: DesignRule;
  mode: string;
  value: number | undefined;
  /** The project's value for every mode (All parameters), shown until the mode gets its own. */
  inherited?: number;
  editable: boolean;
  onChange: (v: number | null) => void;
  /** The optional reason for the project's own value, shown below it. */
  reason?: ReactNode;
}) {
  const { t } = useI18n();
  const id = useId();
  const lib = rule.modes[mode]?.values;
  // What the planner is typing; the saved value shows again once the field is left.
  const [text, setText] = useState<string | null>(null);
  if (!lib) return null;
  const [low, central, high] = lib;
  const used = value ?? inherited ?? central;
  // Flagged, not refused: a project may have its own standard, but 1 km/h for 120 is a slip to catch.
  const outside = low !== high && (used < low - 1e-9 || used > high + 1e-9);
  const commit = (raw: string) => {
    const n = Number(raw.replace(",", "."));
    if (raw.trim() === "" || !Number.isFinite(n) || n <= 0) return;
    onChange(Math.abs(n - central) < 1e-9 && inherited === undefined ? null : n);
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 py-3 first:border-t-0">
      <label htmlFor={id} className="min-w-48 flex-1 font-semibold">
        {rule.label}
      </label>
      <div className="flex items-center gap-1.5">
        <div className="field w-28">
          <input
            id={id}
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            disabled={!editable}
            aria-invalid={outside || undefined}
            value={text ?? num(used)}
            onChange={(e) => {
              setText(e.target.value);
              commit(e.target.value);
            }}
            onBlur={() => setText(null)}
            className="text-end"
          />
        </div>
        <span className="w-12 text-sm text-slate-600">{rule.unit}</span>
      </div>
      <div className="flex min-h-10 w-full flex-wrap items-center gap-x-2 text-sm text-slate-500">
        <span>
          {low !== high
            ? t("prefs.rulesLibraryRange", {
                value: num(central),
                low: num(low),
                high: num(high),
                unit: rule.unit,
              })
            : t("prefs.rulesLibrary", { value: num(central), unit: rule.unit })}
        </span>
        {/* Always laid out, hidden until the value is outside the range, so the row keeps its height and the
            fields below do not move when the warning appears (Syria test, bug 7; B007 retest). */}
        <span
          role={outside ? "status" : undefined}
          aria-hidden={outside ? undefined : true}
          className={`font-semibold text-amber-800 ${outside ? "" : "invisible"}`}
        >
          {t("prefs.outsideRange")}
        </span>
        {value === undefined && inherited !== undefined && <span>· {t("prefs.paramsFromAll")}</span>}
        {editable && value !== undefined && (
          <button
            type="button"
            className="min-h-10 text-blue-700 underline"
            onClick={() => {
              setText(null);
              onChange(null);
            }}
          >
            {t("prefs.delayReset")}
          </button>
        )}
        {reason}
      </div>
    </div>
  );
}

const SEVERITY_LABEL: Record<CustomRule["severity"], MessageKey> = {
  error: "severity.error",
  warning: "severity.warning",
  info: "prefs.checkRecommendation",
};

/**
 * Purpose: the design rules the project makes itself: for each, a name, what it measures, the mode, a minimum or
 * maximum and how Checks shows a break of it; with a button to add one and one to delete each.
 */
/**
 * Purpose: a text or number field that saves as the planner types, so nothing typed is lost when they move on before
 * leaving the field; what they typed shows until they leave it, then the saved value.
 */
function TypedInput({
  value,
  commit,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "onBlur"> & {
  value: string;
  commit: (raw: string) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      {...rest}
      value={text ?? value}
      onChange={(e) => {
        setText(e.target.value);
        commit(e.target.value);
      }}
      onBlur={() => setText(null)}
    />
  );
}

/**
 * Purpose: the project's custom rules in their own section of Project preferences: what to measure, for which
 * mode, the minimum or maximum, and how Checks shows a break of it.
 */
export function CustomRulesSection({
  projectModes,
  preferences,
  editable,
  onPreferences,
}: {
  projectModes: readonly string[];
  preferences: PreferencesDoc | null;
  editable: boolean;
  onPreferences: (doc: PreferencesDoc) => void;
}) {
  const { t } = useI18n();
  return (
    <section
      aria-labelledby="pp-custom-rules"
      className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 md:p-6"
    >
      <h2 id="pp-custom-rules" className="caps m-0">
        {t("prefs.customTitle")}
      </h2>
      <CustomRulesEditor
        modes={projectModes.map(libraryMode)}
        preferences={preferences}
        editable={editable}
        onPreferences={onPreferences}
      />
      {!editable && <p className="mt-3 text-sm text-slate-500">{t("prefs.readOnly")}</p>}
    </section>
  );
}

function CustomRulesEditor({
  modes,
  preferences,
  editable,
  onPreferences,
}: {
  modes: readonly string[];
  preferences: PreferencesDoc | null;
  editable: boolean;
  onPreferences: (doc: PreferencesDoc) => void;
}) {
  const { t } = useI18n();
  const rules = customRulesFrom(preferences);
  const own = [...new Set(modes)].filter((m) => MODE_LABEL[m]);
  const isRail = (m: string) => RAIL_MODES.some((r) => r.id === m);
  const measures = CUSTOM_MEASURES.filter((m) => own.some((x) => (isRail(x) ? m.rail : m.street)));
  // The rules and document as last saved from here: a change made before the page shows the one before it builds on it.
  // A page drawn from the document before that change does not undo it.
  const latest = useRef({ rules, preferences });
  const shown = useRef(preferences);
  if (shown.current !== preferences) {
    shown.current = preferences;
    latest.current = { rules, preferences };
  }
  const save = (next: CustomRule[]) => {
    const doc = withCustomRules(latest.current.preferences, next);
    latest.current = { rules: next, preferences: doc };
    onPreferences(doc);
  };
  const change = (id: string, patch: Partial<CustomRule>) =>
    save(latest.current.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const add = () => {
    const m = measures[0];
    if (!m) return;
    let n = rules.length + 1;
    while (rules.some((r) => r.id === `rule-${n}`)) n++;
    save([
      ...rules,
      { id: `rule-${n}`, name: "", measure: m.id, mode: "*", bound: "min", limit: 0, severity: "warning" },
    ]);
  };
  return (
    <div className="mt-1 flex flex-col gap-2">
      <p className="m-0 text-sm text-slate-600">{t("prefs.customIntro")}</p>
      {rules.map((r) => {
        const m = CUSTOM_MEASURES.find((x) => x.id === r.measure)!;
        const modesOf = own.filter((x) => (isRail(x) ? m.rail : m.street));
        return (
          <fieldset
            key={r.id}
            disabled={!editable}
            className="flex flex-wrap items-center gap-2 rounded border border-slate-200 p-2 text-sm"
          >
            <TypedInput
              aria-label={t("prefs.customName")}
              placeholder={t("prefs.customName")}
              value={r.name}
              commit={(v) => v !== r.name && change(r.id, { name: v })}
              className="min-w-40 flex-1 rounded border border-slate-300 px-2 py-1"
            />
            <select
              aria-label={t("prefs.customMeasure")}
              value={r.measure}
              onChange={(e) => change(r.id, { measure: e.target.value as CustomRule["measure"], mode: "*" })}
              className="rounded border border-slate-300 p-1"
            >
              {measures.map((x) => (
                <option key={x.id} value={x.id}>
                  {t(`prefs.customMeasure.${x.id}` as MessageKey)}
                </option>
              ))}
            </select>
            <select
              aria-label={t("prefs.customMode")}
              value={r.mode}
              onChange={(e) => change(r.id, { mode: e.target.value })}
              className="rounded border border-slate-300 p-1"
            >
              <option value="*">{t("prefs.customAllModes")}</option>
              {modesOf.map((x) => (
                <option key={x} value={x}>
                  {t(MODE_LABEL[x]!)}
                </option>
              ))}
            </select>
            <select
              aria-label={t("prefs.customBound")}
              value={r.bound}
              onChange={(e) => change(r.id, { bound: e.target.value as CustomRule["bound"] })}
              className="rounded border border-slate-300 p-1"
            >
              <option value="min">{t("prefs.customAtLeast")}</option>
              <option value="max">{t("prefs.customAtMost")}</option>
            </select>
            <label className="flex items-center gap-1">
              <TypedInput
                type="number"
                inputMode="decimal"
                aria-label={t("prefs.customLimit")}
                value={String(r.limit)}
                min={0}
                step="any"
                commit={(raw) => {
                  const v = Number(raw.replace(",", "."));
                  if (raw.trim() !== "" && Number.isFinite(v) && v !== r.limit) change(r.id, { limit: v });
                }}
                className="w-24 rounded border border-slate-300 px-1 py-1"
              />
              {m.unit}
            </label>
            <select
              aria-label={t("prefs.customSeverity")}
              value={r.severity}
              onChange={(e) => change(r.id, { severity: e.target.value as CustomRule["severity"] })}
              className="rounded border border-slate-300 p-1"
            >
              {(["error", "warning", "info"] as const).map((v) => (
                <option key={v} value={v}>
                  {t(SEVERITY_LABEL[v])}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="min-h-10 text-blue-700 underline"
              onClick={() => save(rules.filter((x) => x.id !== r.id))}
            >
              {t("prefs.customDelete")}
            </button>
          </fieldset>
        );
      })}
      {editable && measures.length > 0 && (
        <button type="button" className="min-h-10 self-start text-blue-700 underline" onClick={add}>
          {t("prefs.customAdd")}
        </button>
      )}
    </div>
  );
}
