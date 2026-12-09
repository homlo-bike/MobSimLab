import { useMemo, useState } from "react";
import { useI18n } from "../../i18n/i18n";
import { COMMENT_KIND, CommentNoticeList, type CommentNoticeProps } from "../../shell/CommentNoticeList";
import {
  COMMENT_STATUSES,
  type CommentObjectType,
  type CommentStatus,
  type ProjectComment,
  statusOf,
} from "./api";
import { Thread, useProjectComments } from "./Comments";

/** Which threads the tab lists, besides their status. */
type Show = "all" | "unread" | "mentions" | "mine";
const SHOWS: readonly Show[] = ["all", "unread", "mentions", "mine"];

/** What the console's Comments tab needs besides the notices: the open project and how to show an object. */
export interface CommentsTabProps extends CommentNoticeProps {
  /** The open project, whose threads the tab lists. */
  projectId?: string;
  /** The name of an object of the open project, or null when it has none (it was deleted, say). */
  labelOf?: (type: CommentObjectType, id: string) => string | null;
  /** Show a thread's object: zoom the map to it and open its edit tool (or its comments). */
  onOpenObject?: (c: ProjectComment) => void;
}

/** One thread of the open project as the tab lists it. */
interface Row {
  root: ProjectComment;
  replies: number;
  /** The newest comment of the thread, for the order. */
  last: string;
  unread: string[];
  mentionsMe: boolean;
  mine: boolean;
  status: CommentStatus;
}

/**
 * Purpose: the console's Comments tab. "This project" lists every comment thread of the open project, newest
 * activity first, with filters by status (open by default), unread, mentioning the person, their own, the object
 * type, and a search; choosing a thread shows its object (the map zooms to it in its edit tool) and marks it read,
 * and each thread opens in place to reply or change its status. "Other projects" lists the new comments of the
 * person's other projects. Outside a project only the new comments are listed.
 */
export function CommentsTab({
  notices,
  onOpenNotice,
  objectLabel,
  projectId,
  labelOf,
  onOpenObject,
}: CommentsTabProps) {
  const { t, tn, language } = useI18n();
  const ctx = useProjectComments();
  const [scope, setScope] = useState<"here" | "other">("here");
  const [status, setStatus] = useState<CommentStatus | "all">("open");
  const [show, setShow] = useState<Show>("all");
  const [kind, setKind] = useState<CommentObjectType | "all">("all");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const here = ctx !== null && projectId !== undefined;
  const others = notices.comments.filter((n) => n.projectId !== projectId);
  const unreadHere = useMemo(
    () => new Set(notices.comments.filter((n) => n.projectId === projectId).map((n) => n.id)),
    [notices.comments, projectId],
  );

  const rows = useMemo<Row[]>(() => {
    if (!ctx) return [];
    const byRoot = new Map<string, ProjectComment[]>();
    for (const c of ctx.comments) {
      const k = c.parentId ?? c.id;
      byRoot.set(k, [...(byRoot.get(k) ?? []), c]);
    }
    return ctx.comments
      .filter((c) => !c.parentId)
      .map((root) => {
        const all = byRoot.get(root.id) ?? [root];
        return {
          root,
          replies: all.length - 1,
          last: all.reduce((a, c) => (c.createdAt > a ? c.createdAt : a), root.createdAt),
          unread: all.filter((c) => unreadHere.has(c.id)).map((c) => c.id),
          mentionsMe: all.some((c) => c.toReader),
          mine: all.some((c) => c.author?.id === ctx.userId),
          status: statusOf(root),
        };
      })
      .sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : 0));
  }, [ctx, unreadHere]);

  const kinds = useMemo(() => [...new Set(rows.map((r) => r.root.objectType))], [rows]);
  const nameOf = (c: ProjectComment) =>
    (c as ProjectComment & { label?: string | null }).label ??
    labelOf?.(c.objectType, c.objectId) ??
    t(COMMENT_KIND[c.objectType] ?? "comments.title");
  const q = query.trim().toLocaleLowerCase();
  const shown = rows.filter((r) => {
    if (status !== "all" && r.status !== status) return false;
    if (show === "unread" && r.unread.length === 0) return false;
    if (show === "mentions" && !r.mentionsMe) return false;
    if (show === "mine" && !r.mine) return false;
    if (kind !== "all" && r.root.objectType !== kind) return false;
    if (!q) return true;
    const all = ctx?.comments.filter((c) => c.id === r.root.id || c.parentId === r.root.id) ?? [];
    return [nameOf(r.root), ...all.flatMap((c) => [c.body, c.author?.displayName ?? "", c.agent?.name ?? ""])]
      .join("\n")
      .toLocaleLowerCase()
      .includes(q);
  });
  const when = (iso: string) =>
    new Date(iso).toLocaleString(language, {
      dateStyle: "medium",
      timeStyle: "short",
      numberingSystem: "latn",
    });
  const who = (c: ProjectComment) => {
    const name = c.author?.displayName ?? c.fileAuthor ?? t("comments.someone");
    return c.agent ? t("comments.agentOf", { agent: c.agent.name, person: name }) : name;
  };
  const select = "rounded border border-slate-300 bg-white px-1 text-xs";
  const scopeClass = (on: boolean) =>
    `rounded px-2 py-0.5 text-xs ${on ? "bg-blue-100 font-medium text-blue-900" : "text-slate-600 hover:bg-slate-100"}`;

  if (!here || scope === "other")
    return (
      <div className="flex flex-col">
        {here && (
          <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 px-3 py-1">
            <ScopeTabs scope={scope} setScope={setScope} others={others.length} cls={scopeClass} />
          </div>
        )}
        {(here ? others : notices.comments).length === 0 ? (
          <p className="px-3 py-2 text-sm text-slate-500">
            {t(here ? "comments.noOther" : "console.noComments")}
          </p>
        ) : (
          <>
            <div className="flex justify-end px-3 pt-1">
              <button
                type="button"
                className="rounded px-1.5 py-0.5 text-xs text-blue-700 hover:bg-slate-100"
                onClick={() => notices.markRead(here ? { ids: others.map((n) => n.id) } : { all: true })}
              >
                {t("comments.markAllRead")}
              </button>
            </div>
            <CommentNoticeList
              notices={here ? { ...notices, comments: others } : notices}
              onOpenNotice={onOpenNotice}
              objectLabel={objectLabel}
            />
          </>
        )}
      </div>
    );

  return (
    <div className="flex flex-col" data-testid="comments-tab">
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 px-3 py-1">
        <ScopeTabs scope={scope} setScope={setScope} others={others.length} cls={scopeClass} />
        <span className="flex-1" />
        <select
          className={select}
          aria-label={t("comments.filter.status")}
          value={status}
          onChange={(e) => setStatus(e.target.value as CommentStatus | "all")}
        >
          {COMMENT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`comments.status.${s}`)}
            </option>
          ))}
          <option value="all">{t("comments.status.all")}</option>
        </select>
        <select
          className={select}
          aria-label={t("comments.filter.show")}
          value={show}
          onChange={(e) => setShow(e.target.value as Show)}
        >
          {SHOWS.map((s) => (
            <option key={s} value={s}>
              {t(`comments.show.${s}`)}
            </option>
          ))}
        </select>
        <select
          className={select}
          aria-label={t("comments.filter.kind")}
          value={kind}
          onChange={(e) => setKind(e.target.value as CommentObjectType | "all")}
        >
          <option value="all">{t("comments.kind.all")}</option>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {COMMENT_KIND[k] ? t(COMMENT_KIND[k]) : k}
            </option>
          ))}
        </select>
        <input
          type="search"
          className="w-40 rounded border border-slate-300 px-1 text-xs"
          aria-label={t("comments.search")}
          placeholder={t("comments.search")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {unreadHere.size > 0 && (
          <button
            type="button"
            className="rounded px-1.5 py-0.5 text-xs text-blue-700 hover:bg-slate-100"
            onClick={() => notices.markRead({ ids: [...unreadHere] })}
          >
            {t("comments.markAllRead")}
          </button>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="px-3 py-2 text-sm text-slate-500">{t("comments.noThreads")}</p>
      ) : shown.length === 0 ? (
        <p className="px-3 py-2 text-sm text-slate-500">{t("comments.noneMatch")}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0" aria-label={t("comments.title")}>
          {shown.map((r) => (
            <li
              key={r.root.id}
              data-unread={r.unread.length ? "true" : undefined}
              data-to-me={r.mentionsMe ? "true" : undefined}
              className={`border-b border-slate-100 ${r.mentionsMe ? "border-l-4 border-l-amber-400" : ""}`}
            >
              <div className="flex items-start gap-2 px-3 py-1.5">
                <span
                  className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${r.unread.length ? "bg-blue-600" : "bg-transparent"}`}
                  aria-label={r.unread.length ? t("comments.unread") : undefined}
                />
                <button
                  type="button"
                  className="min-w-0 flex-1 text-start"
                  title={t("comments.showObject")}
                  onClick={() => {
                    onOpenObject?.(r.root);
                    if (r.unread.length) notices.markRead({ ids: r.unread });
                  }}
                >
                  <span className="block text-sm">
                    <span className="font-medium text-slate-900">{nameOf(r.root)}</span>
                    <span className="text-xs text-slate-500">
                      {" · "}
                      {COMMENT_KIND[r.root.objectType]
                        ? t(COMMENT_KIND[r.root.objectType])
                        : r.root.objectType}
                    </span>
                    {r.status !== "open" && (
                      <span className="ms-2 rounded bg-slate-200 px-1.5 text-xs text-slate-700">
                        {t(`comments.status.${r.status}`)}
                      </span>
                    )}
                    {r.mentionsMe && (
                      <span className="ms-2 rounded bg-amber-500 px-1.5 text-xs text-white">@</span>
                    )}
                  </span>
                  <span className="block text-xs text-slate-500">
                    {who(r.root)} · <time dateTime={r.last}>{when(r.last)}</time>
                    {r.replies > 0 && ` · ${tn("comments.replies", r.replies)}`}
                  </span>
                  <span className="line-clamp-2 block text-xs break-words text-slate-700">{r.root.body}</span>
                </button>
                <button
                  type="button"
                  className="shrink-0 text-xs text-slate-600 underline"
                  aria-expanded={expanded === r.root.id}
                  onClick={() => setExpanded(expanded === r.root.id ? null : r.root.id)}
                >
                  {expanded === r.root.id ? t("comments.hideThread") : t("comments.showThread")}
                </button>
              </div>
              {expanded === r.root.id && (
                <div className="px-3 pb-2">
                  <Thread root={r.root} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Purpose: the choice between the open project's threads and the other projects' new comments. */
function ScopeTabs({
  scope,
  setScope,
  others,
  cls,
}: {
  scope: "here" | "other";
  setScope: (s: "here" | "other") => void;
  others: number;
  cls: (on: boolean) => string;
}) {
  const { t } = useI18n();
  return (
    <div role="tablist" aria-label={t("comments.title")} className="flex gap-1">
      <button
        type="button"
        role="tab"
        aria-selected={scope === "here"}
        className={cls(scope === "here")}
        onClick={() => setScope("here")}
      >
        {t("comments.thisProject")}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={scope === "other"}
        className={cls(scope === "other")}
        onClick={() => setScope("other")}
      >
        {t("comments.otherProjects", { count: others })}
      </button>
    </div>
  );
}
