import { useId, useState } from "react";
import { formatInt, useI18n } from "../i18n/i18n";

/** Longest reason kept, characters (as AcceptFindings takes one). */
const REASON_MAX = 300;

/**
 * Purpose: under a check that can be accepted, accept every finding of its rule with one reason, in the whole
 * drawing or only in the map's view (Syria plan B2), as one change of the drawing.
 * Inputs: how many findings of the rule can be accepted, and the change, which says how many it accepted.
 */
export function AcceptAllForm({
  count,
  run,
}: {
  count: number;
  run: (reason: string, inView: boolean) => number;
}) {
  const { t } = useI18n();
  const id = useId();
  const [reason, setReason] = useState("");
  // Said under the buttons when nothing was accepted. Once findings are accepted the list shows them as accepted
  // and this form goes with the finding it was under, so there is nothing to say then.
  const [said, setSaid] = useState<string | null>(null);
  const why = reason.trim();
  const accept = (inView: boolean) => {
    if (!why) return;
    const n = run(why, inView);
    setSaid(n > 0 ? null : t("checks.acceptAll.noneInView"));
  };
  return (
    <form
      className="flex flex-col gap-1.5 border-t border-slate-200 pt-2"
      aria-labelledby={`${id}-title`}
      data-testid="check-accept-all"
      onSubmit={(e) => {
        e.preventDefault();
        accept(false);
      }}
    >
      <h4 id={`${id}-title`} className="text-sm text-slate-700">
        {t("checks.acceptAll.title")}
      </h4>
      <label htmlFor={`${id}-reason`} className="text-xs text-slate-700">
        {t("checks.acceptAll.reason")}
      </label>
      <input
        id={`${id}-reason`}
        maxLength={REASON_MAX}
        className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm"
        value={reason}
        onChange={(e) => {
          setReason(e.target.value);
          setSaid(null);
        }}
      />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn min-h-9 text-sm" disabled={!why}>
          {t("checks.acceptAll.all", { count: formatInt(count) })}
        </button>
        <button type="button" className="btn min-h-9 text-sm" disabled={!why} onClick={() => accept(true)}>
          {t("checks.acceptAll.inView")}
        </button>
      </div>
      <p className="text-xs text-slate-600" role="status">
        {said}
      </p>
    </form>
  );
}
