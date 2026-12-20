import { useEffect, useId, useRef, useState } from "react";
import { hasMessage, type Translate, useI18n } from "../../i18n/i18n";
import { offeredModes, usePlannedModes } from "../../projects/plannedModes";
import { LEVELS, RAIL_MODES } from "./modes";
import type { RailMode } from "./types";

/** Class names of the panel's text fields and selects. */
export const field = "rounded border border-slate-300 bg-slate-50 px-2 py-1";
export const input = `${field} min-w-0 max-w-56`;

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-t border-slate-200 pt-3">
      <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">{title}</h3>
      {children}
    </section>
  );
}

export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-2">
      <span className="text-slate-700">{label}</span>
      {children}
    </label>
  );
}

/**
 * Purpose: one number of the panel. What the planner types stays in the field as typed: a number that needs no
 * correction is taken at once, one that would be held at `min` or wrapped (half typed, usually) only when the
 * field is left or Enter is pressed. Typing 220 over a selection used to give 2020, because the first "2" was
 * raised to 20 under the cursor. A value outside `plausible` is taken and flagged.
 */
export function Num({
  value,
  onChange,
  unit,
  min = 0,
  step = 1,
  label,
  wrap,
  plausible,
  blankZero,
}: {
  value: number;
  onChange: (v: number) => void;
  unit: string;
  min?: number;
  step?: number;
  label: string;
  /** An angle: any number is taken and wrapped into 0 … wrap (−139° becomes 221°) instead of clamped to `min`. */
  wrap?: number;
  /** The assumption library's range for this value: outside it the field is flagged, not refused. */
  plausible?: readonly [number, number];
  /** Shown in an empty field while the value is 0 (a straight station's curve radius). */
  blankZero?: string;
}) {
  const { t } = useI18n();
  const hintId = useId();
  const [typed, setTyped] = useState<{ text: string; taken: boolean } | null>(null);
  const parse = (text: string) => {
    // A field left empty or half typed (a lone "-") keeps its value, unless empty has a meaning (`blankZero`).
    if (text.trim() === "" && blankZero !== undefined) return 0;
    const v = Number(text.replace(",", "."));
    return text.trim() === "" || !Number.isFinite(v) ? null : v;
  };
  // With `blankZero`, 0 is a value of its own (such as straight) below the minimum.
  const fit = (v: number) => (blankZero !== undefined && v === 0 ? 0 : wrapOrClamp(v, min, wrap));
  const commit = () => {
    setTyped(null);
    const v = typed && !typed.taken ? parse(typed.text) : null;
    if (v !== null) onChange(fit(v));
  };
  // Text that was taken shows only while it still is the value: another control may have changed it since.
  const text = typed && (!typed.taken || parse(typed.text) === value) ? typed.text : null;
  const outside = plausible !== undefined && (value < plausible[0] - 1e-9 || value > plausible[1] + 1e-9);
  return (
    <span className="flex flex-col items-end gap-0.5">
      <span className="flex items-center gap-1">
        <input
          type="number"
          aria-label={label}
          aria-invalid={outside || undefined}
          aria-describedby={outside ? hintId : undefined}
          min={wrap ? undefined : min}
          step={step}
          value={text ?? (blankZero !== undefined && value === 0 ? "" : Math.round(value * 10) / 10)}
          placeholder={blankZero}
          onChange={(e) => {
            const v = parse(e.target.value);
            const taken = v !== null && fit(v) === v;
            setTyped({ text: e.target.value, taken });
            if (taken && v !== value) onChange(v);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
          }}
          className="w-20 rounded border border-slate-300 px-1 py-0.5 text-end"
        />
        <span className="w-7 text-slate-500">{unit}</span>
      </span>
      {outside && (
        <span id={hintId} role="status" className="max-w-44 text-end text-xs font-semibold text-amber-800">
          {t("prefs.outsideRange")}
        </span>
      )}
    </span>
  );
}

/** Purpose: an angle wrapped into [0, wrap), or any other value held at `min`. */
export function wrapOrClamp(v: number, min: number, wrap?: number): number {
  if (wrap) return ((v % wrap) + wrap) % wrap;
  return Math.max(min, v);
}

export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex rounded border border-slate-300 bg-slate-50 p-0.5"
    >
      {options.map((o) => (
        <button
          key={String(o.id)}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={`flex-1 rounded px-1.5 py-1 text-xs ${value === o.id ? "bg-emerald-800 text-white" : "hover:bg-slate-200"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Purpose: the level options with their short labels ("−1", "Street", "+1") in the current language. */
export const levelOpts = (t: Translate) =>
  LEVELS.map((l) => ({ id: l.id, label: hasMessage(l.short) ? t(l.short) : l.short }));

/** `what` is the whole button text, such as "Delete signal (Del)". */
export function Remove({ onClick, what }: { onClick: () => void; what: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded border border-red-300 px-2 py-1 text-red-700 hover:bg-red-50"
    >
      {what}
    </button>
  );
}

/**
 * Purpose: the railway system of a station or track. Systems are separate infrastructure in one
 * drawing; `null` follows the mode for new elements.
 */
export function ModeRow({ value, onChange }: { value: RailMode; onChange: (m: RailMode) => void }) {
  const { t } = useI18n();
  // Only the railway systems the project plans to use (Project preferences), and this element's own.
  const planned = usePlannedModes();
  return (
    <Row label={t("rail.system")}>
      <select
        aria-label={t("rail.system")}
        value={value}
        onChange={(e) => onChange(e.target.value as RailMode)}
        className={input}
      >
        {offeredModes(RAIL_MODES, (m) => m.id, planned, value).map((m) => (
          <option key={m.id} value={m.id}>
            {t(m.label)}
          </option>
        ))}
      </select>
    </Row>
  );
}

/** Longest note kept on a station, track or switch. */
export const NOTE_MAX = 4000;

/**
 * The planner's own notes on a station, track or switch (#325): why it is there, where a figure comes from.
 * Inputs: the note as stored and a setter (undefined clears it). The text is kept here while it is typed and
 * handed over when the field is left, because every change to the drawing is worked out again.
 */
export function Notes({
  value,
  onChange,
  readOnly = false,
}: {
  value: string | undefined;
  onChange: (v: string | undefined) => void;
  /** Shown but not changed (a member who may only look). */
  readOnly?: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const [typed, setTyped] = useState<{ text: string; of: string } | null>(null);
  const stored = value ?? "";
  // A note typed for another value of the drawing (undo, another element in the same place) is dropped.
  const text = typed && typed.of === stored ? typed.text : stored;
  const keep = () => {
    const next = text.trim();
    if (next !== stored) onChange(next || undefined);
  };
  // Also when the panel closes under the cursor (Escape, another element picked with the keyboard).
  const last = useRef(keep);
  last.current = keep;
  useEffect(() => () => last.current(), []);
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-slate-700">
        {t("fleet.field.notes")}
      </label>
      <textarea
        id={id}
        rows={text.length > 80 || text.includes("\n") ? 4 : 2}
        maxLength={NOTE_MAX}
        className={`${field} w-full`}
        value={text}
        readOnly={readOnly}
        onChange={(e) => setTyped({ text: e.target.value, of: stored })}
        onBlur={() => {
          keep();
          setTyped(null);
        }}
      />
    </div>
  );
}
