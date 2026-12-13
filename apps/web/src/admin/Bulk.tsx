import { type ReactNode, useEffect, useState } from "react";
import { useI18n } from "../i18n/i18n";
import { TrashIcon } from "../shell/icons";
import { useOneSection } from "../shell/oneSection";

/** The look of the Administration lists: one card with a header row, as the settings dialog groups rows. */
export const tableBox = "overflow-x-auto rounded-xl border border-slate-200 bg-white";
export const table = "w-full text-start [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2 [&_th]:text-start";
export const thead = "caps border-b border-slate-200 bg-slate-50";
export const tr = "border-t border-slate-200 first:border-t-0 align-top";

/**
 * Purpose: the rows ticked in an Administration list, for removing several at once.
 * Inputs: the ids that can be ticked now; ticks on rows that went away or can no longer be ticked are dropped.
 * Output: the ticked ids, `toggle(id)`, `all(on)` and `clear()`.
 */
export function useSelection(selectable: readonly string[]) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const key = selectable.join(",");
  useEffect(() => {
    const ok = new Set(key ? key.split(",") : []);
    setPicked((p) => {
      const next = new Set([...p].filter((id) => ok.has(id)));
      return next.size === p.size ? p : next;
    });
  }, [key]);
  return {
    picked,
    toggle: (id: string) =>
      setPicked((p) => {
        const next = new Set(p);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    all: (on: boolean) => setPicked(new Set(on ? selectable : [])),
    clear: () => setPicked(new Set()),
  };
}

/** The tick box in a list's header that ticks every row that can be ticked, or none. */
export function SelectAll({
  selectable,
  picked,
  onAll,
}: {
  selectable: readonly string[];
  picked: ReadonlySet<string>;
  onAll: (on: boolean) => void;
}) {
  const { t } = useI18n();
  const every = selectable.length > 0 && selectable.every((id) => picked.has(id));
  return (
    <input
      type="checkbox"
      aria-label={t("bulk.selectAll")}
      className="h-4 w-4"
      disabled={selectable.length === 0}
      checked={every}
      ref={(el) => {
        if (el) el.indeterminate = !every && picked.size > 0;
      }}
      onChange={(e) => onAll(e.target.checked)}
    />
  );
}

/**
 * The question before a removal that cannot be undone, asked in the list instead of in the browser's own dialog,
 * with an optional reason for the audit log when the removal takes one. Focus starts on Cancel.
 */
export function Confirm({
  text,
  yes,
  withReason,
  onYes,
  onNo,
}: {
  text: string;
  yes: string;
  withReason?: boolean;
  onYes: (reason: string) => void;
  onNo: () => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState("");
  return (
    <div
      role="alertdialog"
      aria-label={text}
      className="flex w-full flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onNo();
      }}
    >
      <span className="min-w-0 flex-1">{text}</span>
      {withReason && (
        <input
          className="input min-w-0 flex-1"
          aria-label={t("bulk.reason")}
          placeholder={t("bulk.reason")}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      )}
      <button type="button" autoFocus className="btn" onClick={onNo}>
        {t("common.cancel")}
      </button>
      <button type="button" className="btn btn-danger" onClick={() => onYes(reason.trim())}>
        {yes}
      </button>
    </div>
  );
}

/**
 * The bar over a list when rows are ticked: how many, and the button that removes them all after one question.
 * Inputs: the number ticked, the button's name, the question, whether a reason is asked, and the removal.
 */
export function BulkBar({
  count,
  action,
  question,
  withReason,
  onConfirm,
  children,
}: {
  count: number;
  action: string;
  question: string;
  withReason?: boolean;
  onConfirm: (reason: string) => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const sec = useOneSection();
  const asking = sec.open === "bulk";
  const { close } = sec;
  useEffect(() => {
    if (count === 0) close();
  }, [count, close]);
  if (count === 0) return null;
  return (
    <div className="flex flex-col gap-2" data-testid="bulk-bar">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
        <span className="font-medium">{t("bulk.selected", { count })}</span>
        {children}
        <button
          type="button"
          className="btn btn-danger ms-auto"
          data-section-toggle=""
          aria-expanded={asking}
          onClick={() => sec.toggle("bulk")}
        >
          <TrashIcon size={18} />
          {action}
        </button>
      </div>
      {asking && (
        <div ref={sec.ref}>
          <Confirm
            text={question}
            yes={action}
            withReason={withReason}
            onNo={sec.close}
            onYes={(reason) => {
              sec.close();
              onConfirm(reason);
            }}
          />
        </div>
      )}
    </div>
  );
}
