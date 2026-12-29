import { useId, useState } from "react";
import { useEngineText } from "../../i18n/engine";
import { useI18n } from "../../i18n/i18n";
import { acceptFinding, withdrawFinding } from "./doc";
import { field } from "./panelControls";
import type { IssueView, Network } from "./types";

/** Longest reason kept, characters. */
const REASON_MAX = 300;

/**
 * Purpose: the findings of one track or switch that the planner may accept one by one (a curve below the design
 * rule, a stretch steeper than the maximum gradient, a turnout on a tight curve), each with Accept and a reason, or
 * with its reason and Withdraw.
 * An accepted finding counts as information: it stays in the list and no longer blocks publishing.
 * Inputs: the drawing, the track's findings and a setter for the drawing. Renders nothing without such findings.
 */
export function AcceptFindings({
  doc,
  issues,
  setDoc,
}: {
  doc: Network;
  issues: readonly IssueView[];
  setDoc: (d: Network) => void;
}) {
  const { t } = useI18n();
  const issueText = useEngineText();
  const id = useId();
  // The finding whose reason is being typed (its place in the list), and the text.
  const [open, setOpen] = useState<{ k: number; reason: string } | null>(null);
  const list = issues.filter((i) => i.accept);
  if (!list.length) return null;
  return (
    <div className="flex flex-col gap-2">
      <h4 className="text-slate-700">{t("rail.accept.title")}</h4>
      <ul className="m-0 flex list-none flex-col gap-2 p-0 text-xs">
        {list.map((i, k) => {
          const at = i.accept!;
          const typing = open?.k === k;
          const reason = open?.reason.trim() ?? "";
          return (
            <li key={`${at.kind}-${at.x}-${at.y}`} className="rounded-lg border border-slate-200 p-2">
              <p
                className={
                  i.severity === "error"
                    ? "text-red-700"
                    : i.severity === "warning"
                      ? "text-amber-700"
                      : "text-slate-600"
                }
              >
                {issueText(i)}
              </p>
              {i.accepted !== undefined ? (
                <p className="mt-1 flex flex-wrap items-center gap-x-2 text-slate-700">
                  <span className="min-w-0 flex-1">{t("rail.accept.accepted", { reason: i.accepted })}</span>
                  <button
                    type="button"
                    className="min-h-10 text-blue-700 underline"
                    onClick={() => setDoc(withdrawFinding(doc, at))}
                  >
                    {t("rail.accept.withdraw")}
                  </button>
                </p>
              ) : typing ? (
                <form
                  className="mt-1 flex flex-col gap-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!reason) return;
                    setDoc(acceptFinding(doc, at, reason));
                    setOpen(null);
                  }}
                >
                  <label htmlFor={`${id}-${k}`} className="text-slate-700">
                    {t("rail.accept.reason")}
                  </label>
                  <input
                    id={`${id}-${k}`}
                    autoFocus
                    maxLength={REASON_MAX}
                    className={`${field} w-full`}
                    value={open.reason}
                    onChange={(e) => setOpen({ k, reason: e.target.value })}
                  />
                  <span className="flex gap-2">
                    <button type="submit" className="btn btn-pri" disabled={!reason}>
                      {t("rail.accept.button")}
                    </button>
                    <button type="button" className="btn" onClick={() => setOpen(null)}>
                      {t("common.cancel")}
                    </button>
                  </span>
                </form>
              ) : (
                <button
                  type="button"
                  className="mt-1 min-h-10 text-blue-700 underline"
                  onClick={() => setOpen({ k, reason: "" })}
                >
                  {t("rail.accept.button")}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-slate-500">{t("rail.accept.hint")}</p>
    </div>
  );
}
