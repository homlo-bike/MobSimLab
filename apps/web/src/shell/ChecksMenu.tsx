import { useState } from "react";
import { useI18n } from "../i18n/i18n";
import { CheckList, useCheckCounts } from "./CheckList";
import { type CommentNoticeProps, CommentNoticeList } from "./CommentNoticeList";
import { BellIcon } from "./icons";
import { useMessageConsole } from "./messageConsole";
import { anchorOf, Popover } from "./Popover";

export { COMMENT_KIND } from "./CommentNoticeList";

/**
 * The notifications (bell) button in a project's top bar: new comments and replies on the person's projects
 * (`notices`), newest first, each opening its object's comments; then the live checks of every drawing tool
 * (street lines, railway, depots and the plugins' tools), grouped by tool, errors first. The badge counts errors,
 * warnings and new comments. Left out while the message console has the checks and comments (App settings).
 * Inputs: `notices` and `onOpenNotice` (left out: checks only); `objectLabel` names an object of the open project.
 */
export function ChecksMenu({ notices, onOpenNotice, objectLabel }: Partial<CommentNoticeProps> = {}) {
  const { t, tn } = useI18n();
  const [at, setAt] = useState<ReturnType<typeof anchorOf> | null>(null);
  const inConsole = useMessageConsole().checks;
  const { errors, warnings } = useCheckCounts();
  if (inConsole) return null;
  const fresh = notices?.total ?? 0;
  const count = errors + warnings + fresh;
  const checksLabel = errors + warnings > 0 ? t("checks.menuCount", { errors, warnings }) : t("checks.menu");
  const label = fresh > 0 ? `${checksLabel} · ${tn("comments.newCount", fresh)}` : checksLabel;
  return (
    <>
      <button
        type="button"
        className="icon-btn relative"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={Boolean(at)}
        data-tour="checks"
        onClick={(e) => setAt(at ? null : anchorOf(e.currentTarget))}
      >
        <BellIcon />
        {count > 0 && (
          <span
            aria-hidden="true"
            className={`absolute top-1 end-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold text-white ${errors > 0 ? "bg-red-600" : warnings > 0 ? "bg-amber-500" : "bg-blue-600"}`}
          >
            {count > 99 ? "99+" : count}
          </span>
        )}
      </button>
      {at && (
        <Popover at={at} align="right" label={t("checks.menu")} onClose={() => setAt(null)}>
          <div className="max-h-[70vh] w-[min(26rem,calc(100vw-2rem))] overflow-auto overscroll-contain">
            {notices && notices.comments.length > 0 && (
              <section aria-label={t("comments.notices")} className="border-b border-slate-200 pb-2">
                <div className="flex items-center gap-2 px-3 pt-2 pb-1">
                  <span className="flex-1 font-semibold">
                    {t("comments.notices")} · {fresh > 99 ? "99+" : fresh}
                  </span>
                  <button
                    type="button"
                    className="rounded px-1.5 py-0.5 text-xs text-blue-700 hover:bg-slate-100"
                    onClick={() => notices.markRead({ all: true })}
                  >
                    {t("comments.markAllRead")}
                  </button>
                </div>
                <CommentNoticeList
                  notices={notices}
                  onOpenNotice={onOpenNotice}
                  objectLabel={objectLabel}
                  menu
                  onPick={() => setAt(null)}
                />
              </section>
            )}
            <div className="px-3 pt-2 pb-1 font-semibold">{t("checks.title")}</div>
            <CheckList menu onPick={() => setAt(null)} />
          </div>
        </Popover>
      )}
    </>
  );
}
