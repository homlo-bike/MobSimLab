import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useI18n } from "../../i18n/i18n";
import { mentionables, mentionsIn } from "../agent-chat/AgentChatPanel";
import {
  type CommentMentions,
  type CommentObjectType,
  type CommentPlace,
  type CommentParticipants,
  type CommentsApi,
  type CommentStatus,
  type ProjectComment,
  statusOf,
} from "./api";
import { engineErrorText } from "../../i18n/engine";
import { ConsoleLine } from "../../shell/messageConsole";

/** The project's comments and what the person may do with them, shared by every panel of the workspace. */
interface CommentsState {
  comments: ProjectComment[];
  /** Who can be @-mentioned: the project's members and their agent sessions in it. */
  participants: CommentParticipants;
  error: string | null;
  /** Owners, Editors and Commenters write, and Viewers while the project lets them; others read. */
  canComment: boolean;
  /** Owners and Editors delete anyone's comments. */
  canModerate: boolean;
  userId: string | null;
  run: (job: (api: CommentsApi) => Promise<unknown>) => Promise<boolean>;
}

/**
 * A stop of a rail or street service line that its comments can name with "#": a station of the railway (shown in
 * the railway tool) or a street line's stop (shown on the map at its place).
 */
export interface CommentStop {
  name: string;
  station?: number;
  at?: [number, number];
}

/** The stops of a line that its comments can name, and what to do when one is chosen in a comment. */
interface StopRefs {
  stopsOf?: (type: CommentObjectType, id: string) => readonly CommentStop[] | null;
  onStop?: (stop: CommentStop) => void;
}

const Ctx = createContext<CommentsState | null>(null);
const StopCtx = createContext<StopRefs>({});

const NO_PARTICIPANTS: CommentParticipants = { people: [], agents: [] };

/** Purpose: the project's comments and who can be @-mentioned, for components below the provider; null outside. */
export function useProjectComments(): Pick<
  CommentsState,
  "comments" | "participants" | "canComment" | "canModerate" | "userId" | "run"
> | null {
  return useContext(Ctx);
}

/** Purpose: the key of an object in the comment counts. */
export const objectKey = (type: CommentObjectType, id: string | number) => `${type}:${id}`;

/**
 * Purpose: load a project's comments and share them with the panels below (the editors render their panels
 * through portals, which keep this context). Loads again at each `ping` (the live connection says the project's
 * comments changed) and when the window gets focus, so comments others wrote show up at once. Without an `api`
 * nothing is shown.
 */
export function CommentsProvider({
  api,
  canComment,
  canModerate,
  userId,
  ping = 0,
  stopsOf,
  onStop,
  children,
}: {
  api: CommentsApi | null;
  canComment: boolean;
  canModerate: boolean;
  userId: string | null;
  /** Grows each time the live connection says the project's comments changed. */
  ping?: number;
  /** The stops of a rail or street service line that its comments can name with "#". */
  stopsOf?: StopRefs["stopsOf"];
  /** Show a stop named in a comment. */
  onStop?: StopRefs["onStop"];
  children: ReactNode;
}) {
  const [comments, setComments] = useState<ProjectComment[]>([]);
  const [participants, setParticipants] = useState<CommentParticipants>(NO_PARTICIPANTS);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!api) return;
    try {
      const r = await api.list();
      setComments(r.comments);
      setParticipants(r.participants ?? NO_PARTICIPANTS);
      setError(null);
    } catch (e) {
      setError(engineErrorText(e));
    }
  }, [api]);

  useEffect(() => {
    void reload();
    const onFocus = () => void reload();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [reload]);
  useEffect(() => {
    if (ping) void reload();
  }, [ping, reload]);

  const run = useCallback(
    async (job: (a: CommentsApi) => Promise<unknown>) => {
      if (!api) return false;
      try {
        await job(api);
        await reload();
        return true;
      } catch (e) {
        setError(engineErrorText(e));
        return false;
      }
    },
    [api, reload],
  );

  const value = useMemo<CommentsState | null>(
    () => (api ? { comments, participants, error, canComment, canModerate, userId, run } : null),
    [api, comments, participants, error, canComment, canModerate, userId, run],
  );
  const stops = useMemo<StopRefs>(() => ({ stopsOf, onStop }), [stopsOf, onStop]);
  return (
    <Ctx.Provider value={value}>
      <StopCtx.Provider value={stops}>{children}</StopCtx.Provider>
    </Ctx.Provider>
  );
}

/** Purpose: the number of open threads (not resolved, dismissed or archived) per object, by `objectKey`. */
export function useOpenThreads(): ReadonlyMap<string, number> {
  const ctx = useContext(Ctx);
  return useMemo(() => {
    const m = new Map<string, number>();
    for (const c of ctx?.comments ?? [])
      if (!c.parentId && statusOf(c) === "open") {
        const k = objectKey(c.objectType, c.objectId);
        m.set(k, (m.get(k) ?? 0) + 1);
      }
    return m;
  }, [ctx?.comments]);
}

/** Purpose: a small badge with an object's open threads; nothing when it has none or comments are off. */
export function CommentBadge({ type, id }: { type: CommentObjectType; id: string | number }) {
  const { tn } = useI18n();
  const n = useOpenThreads().get(objectKey(type, id)) ?? 0;
  if (!n) return null;
  return (
    <span
      className="ml-auto shrink-0 rounded-full bg-amber-100 px-1.5 text-xs font-medium text-amber-900"
      title={tn("comments.openThreads", n)}
      aria-label={tn("comments.openThreads", n)}
    >
      💬 {n}
    </span>
  );
}

/**
 * Purpose: the comment threads of one object, with a box to start a thread for those who may comment.
 * Open threads come first; resolved and dismissed ones stay folded until asked for; archived ones show only in the
 * console's Comments tab. Nothing renders outside a provider.
 */
export function ObjectComments({
  type,
  id,
  place,
  onAdded,
}: {
  type: CommentObjectType;
  id: string | number;
  /** A map pin, street or street strip: where a new thread on it is, and the name it is listed by. */
  place?: CommentPlace;
  /** Told the first comment of a thread started here (a new map pin gets its id from the server). */
  onAdded?: (c: ProjectComment) => void;
}) {
  const { t, tn } = useI18n();
  const ctx = useContext(Ctx);
  const [showResolved, setShowResolved] = useState(false);
  const objectId = String(id);
  const all = ctx?.comments;
  const threads = useMemo(
    () => (all ?? []).filter((c) => !c.parentId && c.objectType === type && c.objectId === objectId),
    [all, type, objectId],
  );
  if (!ctx) return null;
  const open = threads.filter((c) => statusOf(c) === "open");
  const resolved = threads.filter((c) => statusOf(c) === "resolved" || statusOf(c) === "dismissed");
  const archived = threads.filter((c) => statusOf(c) === "archived").length;

  return (
    <section aria-label={t("comments.title")} className="flex flex-col gap-2 border-t border-slate-200 pt-3">
      <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
        {t("comments.title")}
        {open.length > 0 && ` (${open.length})`}
      </h3>
      <ConsoleLine
        kind="error"
        source={t("tab.label")}
        text={ctx.error ? t("comments.failed", { error: ctx.error }) : null}
      />
      {threads.length === archived && <p className="text-xs text-slate-600">{t("comments.none")}</p>}
      {open.map((c) => (
        <Thread key={c.id} root={c} />
      ))}
      {resolved.length > 0 && (
        <button
          type="button"
          className="self-start text-xs text-slate-600 underline"
          aria-expanded={showResolved}
          onClick={() => setShowResolved((s) => !s)}
        >
          {showResolved ? t("comments.hideResolved") : tn("comments.showResolved", resolved.length)}
        </button>
      )}
      {showResolved && resolved.map((c) => <Thread key={c.id} root={c} />)}
      {archived > 0 && <p className="text-xs text-slate-500">{tn("comments.archivedHere", archived)}</p>}
      {ctx.canComment ? (
        <Composer
          object={{ type, id: objectId }}
          label={t("comments.new")}
          submit={t("comments.post")}
          onSubmit={(body, mentions, requestKey) =>
            ctx.run((a) =>
              a
                .add({
                  objectType: type,
                  objectId,
                  body,
                  ...withMentions(mentions),
                  ...(place ?? {}),
                  requestKey,
                })
                .then((c) => onAdded?.(c)),
            )
          }
        />
      ) : (
        <p className="text-xs text-slate-500">{t("comments.readOnly")}</p>
      )}
    </section>
  );
}

/** Purpose: the mentions to send, or nothing when there are none (older servers refuse the field). */
function withMentions(m: CommentMentions): { mentions?: CommentMentions } {
  return m.people.length || m.agents.length ? { mentions: m } : {};
}

/** The message that says who set a thread's status, by status. */
const STATUS_BY = {
  resolved: "comments.resolvedBy",
  dismissed: "comments.dismissedBy",
  archived: "comments.archivedBy",
} as const;

/**
 * Purpose: one thread: its first comment and the replies, who closed it, and what the person may do with it:
 * reply, and set its status (resolve, dismiss, archive, reopen). Also used by the console's Comments tab.
 */
export function Thread({ root }: { root: ProjectComment }) {
  const { t } = useI18n();
  const ctx = useContext(Ctx)!;
  const [replying, setReplying] = useState(false);
  const replies = ctx.comments.filter((c) => c.parentId === root.id);
  const status = statusOf(root);
  const set = (s: CommentStatus) => void ctx.run((a) => a.setStatus(root.id, s));
  return (
    <article
      data-status={status}
      className={`rounded-lg border p-2 ${status === "open" ? "border-amber-200 bg-amber-50/40" : "border-slate-200 bg-slate-50"}`}
    >
      <Comment c={root} />
      {replies.map((r) => (
        <div key={r.id} className="mt-2 border-l-2 border-slate-200 pl-2">
          <Comment c={r} />
        </div>
      ))}
      {status !== "open" && (
        <p className="mt-1 text-xs text-slate-500">
          {t(STATUS_BY[status], {
            name: root.resolvedBy?.displayName ?? root.fileResolvedBy ?? t("comments.someone"),
          })}
        </p>
      )}
      {ctx.canComment && (
        <div className="mt-1 flex flex-wrap gap-3 text-xs">
          {status === "open" && (
            <button type="button" className="text-slate-700 underline" onClick={() => setReplying((r) => !r)}>
              {t("comments.reply")}
            </button>
          )}
          {status === "open" ? (
            <>
              <button type="button" className="text-slate-700 underline" onClick={() => set("resolved")}>
                {t("comments.resolve")}
              </button>
              <button type="button" className="text-slate-700 underline" onClick={() => set("dismissed")}>
                {t("comments.dismiss")}
              </button>
            </>
          ) : (
            <button type="button" className="text-slate-700 underline" onClick={() => set("open")}>
              {t("comments.reopen")}
            </button>
          )}
          {status !== "archived" && (
            <button type="button" className="text-slate-700 underline" onClick={() => set("archived")}>
              {t("comments.archive")}
            </button>
          )}
        </div>
      )}
      {replying && (
        <Composer
          object={{ type: root.objectType, id: root.objectId }}
          label={t("comments.replyLabel")}
          submit={t("comments.reply")}
          autoFocus
          onCancel={() => setReplying(false)}
          onSubmit={async (body, mentions, requestKey) => {
            const ok = await ctx.run((a) =>
              a.add({ ...target(root), body, parentId: root.id, ...withMentions(mentions), requestKey }),
            );
            if (ok) setReplying(false);
            return ok;
          }}
        />
      )}
    </article>
  );
}
const target = (c: ProjectComment) => ({ objectType: c.objectType, objectId: c.objectId });

function Comment({ c }: { c: ProjectComment }) {
  const { t, language } = useI18n();
  const ctx = useContext(Ctx)!;
  const [editing, setEditing] = useState(false);
  // A comment one of the person's agents wrote is the agent's to edit; the person may still delete it.
  const authored = c.author !== null && c.author.id === ctx.userId;
  const mine = authored && !c.agent;
  const canDelete = ctx.canComment && (authored || ctx.canModerate);
  const name = c.author?.displayName ?? c.fileAuthor ?? t("comments.someone");
  const when = new Date(c.createdAt).toLocaleString(language, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <div
      data-to-me={c.toReader ? "true" : undefined}
      className={c.toReader ? "-ml-1 border-l-4 border-l-amber-400 pl-1" : undefined}
    >
      <p className="text-xs text-slate-600">
        <span className={`font-medium ${c.agent ? "text-violet-800" : "text-slate-800"}`}>
          {c.agent ? t("comments.agentOf", { agent: c.agent.name, person: name }) : name}
        </span>
        {" · "}
        <time dateTime={c.createdAt}>{when}</time>
        {c.editedAt && ` · ${t("comments.edited")}`}
        {c.fromFile && ` · ${t("mslab.fromFile")}`}
      </p>
      {editing ? (
        <Composer
          object={{ type: c.objectType, id: c.objectId }}
          label={t("comments.editLabel")}
          submit={t("comments.save")}
          initial={c.body}
          autoFocus
          onCancel={() => setEditing(false)}
          onSubmit={async (body, mentions) => {
            const ok = await ctx.run((a) => a.edit(c.id, body, mentions));
            if (ok) setEditing(false);
            return ok;
          }}
        />
      ) : (
        <p className="break-words whitespace-pre-wrap text-slate-900">
          <Body c={c} />
        </p>
      )}
      {!editing && ctx.canComment && (mine || canDelete) && (
        <div className="mt-0.5 flex gap-3 text-xs">
          {mine && (
            <button type="button" className="text-slate-600 underline" onClick={() => setEditing(true)}>
              {t("comments.edit")}
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              className="text-red-700 underline"
              onClick={() => {
                if (
                  window.confirm(c.parentId ? t("comments.confirmDelete") : t("comments.confirmDeleteThread"))
                )
                  void ctx.run((a) => a.remove(c.id));
              }}
            >
              {t("comments.delete")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Purpose: split a comment's text at the "#Stop" names of its line's stops (longest names first, so "#Main
 * Street East" wins over "#Main Street"). Output: text and the stops named, in order.
 */
export function stopSegments(
  body: string,
  stops: readonly CommentStop[],
): (string | { text: string; stop: CommentStop })[] {
  const named = [...stops].filter((s) => s.name.trim()).sort((a, b) => b.name.length - a.name.length);
  if (!named.length || !body.includes("#")) return [body];
  const out: (string | { text: string; stop: CommentStop })[] = [];
  let plain = "";
  for (let i = 0; i < body.length;) {
    const hit =
      body[i] === "#"
        ? named.find(
            (s) => body.startsWith(s.name, i + 1) && !/[\p{L}\p{N}]/u.test(body[i + 1 + s.name.length] ?? ""),
          )
        : undefined;
    if (hit) {
      if (plain) out.push(plain);
      plain = "";
      out.push({ text: `#${hit.name}`, stop: hit });
      i += hit.name.length + 1;
    } else plain += body[i++];
  }
  if (plain) out.push(plain);
  return out;
}

/** Purpose: a comment's text, with the line's stops it names as links that show them. */
function Body({ c }: { c: ProjectComment }) {
  const { t } = useI18n();
  const { stopsOf, onStop } = useContext(StopCtx);
  const stops = stopsOf?.(c.objectType, c.objectId);
  if (!stops?.length) return <>{c.body}</>;
  return (
    <>
      {stopSegments(c.body, stops).map((p, i) =>
        typeof p === "string" ? (
          p
        ) : onStop && (p.stop.at || p.stop.station !== undefined) ? (
          <button
            key={i}
            type="button"
            className="font-medium text-blue-700 underline"
            title={t("comments.showStop")}
            onClick={() => onStop(p.stop)}
          >
            {p.text}
          </button>
        ) : (
          <span key={i} className="font-medium">
            {p.text}
          </span>
        ),
      )}
    </>
  );
}

/** Most characters in a comment (apps/api/src/comments/comments.controller.ts). */
const MAX_LENGTH = 4000;

function Composer({
  object,
  label,
  submit,
  initial = "",
  autoFocus = false,
  onSubmit,
  onCancel,
}: {
  /** The object commented on: a service line's stops can be named with "#". */
  object: { type: CommentObjectType; id: string };
  label: string;
  submit: string;
  initial?: string;
  autoFocus?: boolean;
  /**
   * Told the text, who it @-mentions ("@Name" of a member or agent session in it) and the draft's key, which stays
   * the same until the draft is sent, so a resend after a lost answer is not saved twice.
   */
  onSubmit: (body: string, mentions: CommentMentions, requestKey: string) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const { t } = useI18n();
  const ctx = useContext(Ctx);
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [draftKey, setDraftKey] = useState(() => crypto.randomUUID());
  const box = useRef<HTMLTextAreaElement>(null);
  const people = useMemo(() => mentionables(ctx?.participants ?? NO_PARTICIPANTS), [ctx?.participants]);
  const { stopsOf } = useContext(StopCtx);
  const stops = stopsOf?.(object.type, object.id) ?? [];
  const body = text.trim();
  // The name being typed after "@" (people and agents) or "#" (the line's stops), for suggestions.
  const typed = /(?:^|\s)([@#])([^@#\n]{0,40})$/.exec(text);
  const typing = typed?.[2] ?? null;
  const starts = (name: string) =>
    typing !== null && name.toLocaleLowerCase().startsWith(typing.toLocaleLowerCase());
  const suggestions: { key: string; label: string; insert: string }[] =
    typed?.[1] === "@"
      ? people
          .filter((m) => starts(m.name))
          .slice(0, 8)
          .map((m) => ({
            key: `${m.kind}-${m.id}`,
            label: `@${m.name}${m.of ? ` · ${m.of}` : ""}`,
            insert: m.name,
          }))
      : typed?.[1] === "#"
        ? stops
            .filter((st) => starts(st.name))
            .slice(0, 8)
            .map((st, i) => ({ key: `stop-${i}-${st.name}`, label: `#${st.name}`, insert: st.name }))
        : [];
  return (
    <form
      className="mt-1 flex flex-col gap-1"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!body || busy) return;
        setBusy(true);
        const ok = await onSubmit(body, mentionsIn(body, people), draftKey);
        setBusy(false);
        if (ok) setDraftKey(crypto.randomUUID());
        if (ok && !initial) setText("");
      }}
    >
      <label className="flex flex-col gap-1">
        <span className="sr-only">{label}</span>
        <textarea
          ref={box}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={label}
          maxLength={MAX_LENGTH}
          rows={2}
          autoFocus={autoFocus}
          className="rounded border border-slate-300 px-2 py-1 text-sm"
        />
      </label>
      {suggestions.length > 0 && (
        <ul
          role="listbox"
          aria-label={t("comments.mentionList")}
          className="m-0 flex list-none flex-wrap gap-1 p-0"
        >
          {suggestions.map((m) => (
            <li key={m.key}>
              <button
                type="button"
                role="option"
                aria-selected={false}
                className="rounded bg-slate-100 px-2 py-0.5 text-xs hover:bg-amber-100"
                onClick={() => {
                  setText((v) => `${v.slice(0, v.length - (typing?.length ?? 0))}${m.insert} `);
                  box.current?.focus();
                }}
              >
                {m.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={!body || busy}
          className="rounded bg-slate-900 px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
        >
          {submit}
        </button>
        {onCancel && (
          <button type="button" className="rounded px-2 py-1 text-xs text-slate-700" onClick={onCancel}>
            {t("comments.cancel")}
          </button>
        )}
      </div>
    </form>
  );
}
