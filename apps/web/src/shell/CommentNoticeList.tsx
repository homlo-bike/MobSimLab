import type { CommentObjectType } from "../features/comments/api";
import type { CommentNotice, CommentNotices } from "../features/comments/notices";
import { useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";

/** The name of one object of a kind, for a notice whose object is not in the open project. */
export const COMMENT_KIND: Record<CommentObjectType, MessageKey> = {
  station: "comments.kind.station",
  track: "comments.kind.track",
  switch: "comments.kind.switch",
  signal: "comments.kind.signal",
  "service-line": "comments.kind.service-line",
  "street-line": "comments.kind.street-line",
  depot: "comments.kind.depot",
  "map-pin": "comments.kind.map-pin",
  street: "comments.kind.street",
  junction: "comments.kind.junction",
  "simulation-run": "comments.kind.simulation-run",
};

/** What the comments list needs: the new comments, how to open one, and the name of an object of the project. */
export interface CommentNoticeProps {
  notices: CommentNotices;
  onOpenNotice?: (n: CommentNotice) => void;
  objectLabel?: (n: CommentNotice) => string | null;
}

/**
 * Purpose: the person's new comments and replies, newest first, each opening its object's comments. Used by the
 * notifications (bell) list and by the Comments tab of the message console.
 * Inputs: the notices; `onPick`, called before a comment is opened (the bell closes its list); `menu` when the list
 * is in a menu.
 */
export function CommentNoticeList({
  notices,
  onOpenNotice,
  objectLabel,
  onPick,
  menu = false,
}: CommentNoticeProps & { onPick?: () => void; menu?: boolean }) {
  const { t, language } = useI18n();
  const when = (iso: string) =>
    new Date(iso).toLocaleString(language, {
      dateStyle: "medium",
      timeStyle: "short",
      numberingSystem: "latn",
    });
  return (
    <ul className="m-0 flex list-none flex-col p-0" aria-label={t("comments.notices")}>
      {notices.comments.map((n) => {
        const name = n.author?.displayName || t("comments.someone");
        const object = objectLabel?.(n) ?? t(COMMENT_KIND[n.objectType]);
        return (
          <li key={n.id}>
            <button
              type="button"
              role={menu ? "menuitem" : undefined}
              className="menu-item min-h-0 items-start py-1.5"
              onClick={() => {
                onPick?.();
                onOpenNotice?.(n);
              }}
            >
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-blue-600" aria-hidden="true" />
              <span className="min-w-0 flex-1 text-sm font-normal break-words">
                {t(n.parentId ? "comments.noticeReply" : "comments.noticeComment", { name, object })}
                <span className="block text-xs text-slate-500">
                  {n.projectName} · <time dateTime={n.createdAt}>{when(n.createdAt)}</time>
                </span>
                <span className="block text-xs text-slate-600 line-clamp-2">{n.body}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
