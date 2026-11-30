import { useId, useState } from "react";
import { useI18n } from "../i18n/i18n";
import { MAX_REASON, type PreferencesDoc, prefValue, reasonOf, withReason } from "./preferences";

/**
 * Purpose: the optional reason for the project's own value of one assumption. The project's audit log records
 * it with the change (who, when, old and new value). Shown only while the project has its own value; saved
 * when the field is left. Until a reason exists it is one link in the row of hints, and the field opens when
 * the planner asks for it, so that a changed value never moves the fields below it.
 */
export function ReasonField({
  valueId,
  preferences,
  editable,
  onPreferences,
}: {
  /** Assumption id of the value, for example `street.mixed_traffic_delay_share`. */
  valueId: string;
  preferences: PreferencesDoc | null | undefined;
  editable: boolean;
  onPreferences: (doc: PreferencesDoc) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const saved = reasonOf(preferences, valueId);
  // What the planner is typing; saved when the field is left.
  const [text, setText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  if (prefValue(preferences, valueId) === undefined) return null;
  if (!editable)
    return saved ? (
      <p className="m-0 w-full text-sm text-slate-600">
        {t("prefs.reason")}: {saved}
      </p>
    ) : null;
  const commit = () => {
    if (text !== null && text.trim() !== saved) onPreferences(withReason(preferences, valueId, text));
    setText(null);
    setOpen(false);
  };
  if (!open && !saved)
    return (
      <button type="button" className="min-h-10 text-blue-700 underline" onClick={() => setOpen(true)}>
        {t("prefs.reason")}
      </button>
    );
  return (
    <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1">
      <label htmlFor={id} className="text-sm text-slate-600">
        {t("prefs.reason")}
      </label>
      <div className="field min-w-48 flex-1">
        <input
          id={id}
          // Opened by the planner's own press, so the focus follows it.
          autoFocus={open}
          maxLength={MAX_REASON}
          value={text ?? saved}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
      </div>
    </div>
  );
}
