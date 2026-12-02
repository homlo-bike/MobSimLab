import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { tNow, useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";
import { CheckList, useCheckCounts } from "./CheckList";
import { type CommentNoticeProps, CommentNoticeList } from "./CommentNoticeList";

/** The kinds of message the console shows, in the order App settings lists them. */
export const CONSOLE_KINDS = ["tool", "suggestion", "warning", "system", "error", "agent"] as const;
export type ConsoleKind = (typeof CONSOLE_KINDS)[number];

/** One line of the console. */
export interface ConsoleEntry {
  id: number;
  /** When it was said (ms since 1970). */
  at: number;
  kind: ConsoleKind;
  /** What said it: a tool's name or an agent's. */
  source: string;
  text: string;
  /** How many times in a row the same thing was said. */
  times: number;
  /** A notice that holds while its condition does (useConsoleNotice): its key, for its buttons. */
  notice?: string;
}

/** A button on a console line, such as Recalculate: shown while the line's notice holds. */
export interface ConsoleAction {
  label: string;
  run: () => void;
  /** The main thing to do (drawn as the primary button). */
  primary?: boolean;
}

/** A notice that holds now: the line it is on, and its buttons' labels (a "!" before the primary one's). */
interface Standing {
  entry: number;
  labels: string[];
}

/** The console keeps this many lines; older ones drop off. */
const KEEP = 300;
/** How often the console asks the server what connected agents did. */
const AGENT_POLL_MS = 20_000;

interface Store {
  /** The console is switched on in App settings: the tools send their messages here instead of over the map. */
  on: boolean;
  kinds: ReadonlySet<ConsoleKind>;
  /** The checks of every tool are in the console's Checks tab (App settings) instead of under the bell. */
  checks: boolean;
  entries: readonly ConsoleEntry[];
  post: (kind: ConsoleKind, source: string, text: string) => void;
  clear: () => void;
  /** The notices that hold now, by key. */
  standing: ReadonlyMap<string, Standing>;
  raise: (key: string, kind: ConsoleKind, source: string, text: string, labels: string[]) => void;
  settle: (key: string) => void;
  /** What each notice's buttons do, by key: kept current on every render, without redrawing the console. */
  runs: Map<string, (() => void)[]>;
}

const ConsoleContext = createContext<Store | null>(null);

const OFF: Pick<Store, "on" | "post" | "kinds" | "checks"> = {
  on: false,
  post: () => {},
  kinds: new Set(),
  checks: false,
};

/**
 * Purpose: keep the messages of the map tools and connected agents for the message console (App settings), so
 * they stay readable after they change instead of floating over the map. The history lasts while the page is
 * open, across projects and tabs.
 * Inputs: whether the console is on, the kinds it shows (all when absent), and whether to follow what the
 * person's AI agents do (they may use agents and the console shows that kind), and whether the console has the
 * Checks tab (`checks`, off when absent).
 */
export function MessageConsoleProvider({
  on,
  kinds,
  agents,
  checks = false,
  children,
}: {
  on: boolean;
  kinds: readonly ConsoleKind[] | undefined;
  agents: boolean;
  checks?: boolean;
  children: ReactNode;
}) {
  const [entries, setEntries] = useState<readonly ConsoleEntry[]>([]);
  const next = useRef(1);
  const post = useCallback((kind: ConsoleKind, source: string, text: string) => {
    const at = Date.now();
    setEntries((prev) => {
      const last = prev[prev.length - 1];
      // The same message again (a tool picked twice, the same click refused twice) adds up on its line.
      if (last && last.kind === kind && last.source === source && last.text === text)
        return [...prev.slice(0, -1), { ...last, at, times: last.times + 1 }];
      const added = [...prev, { id: next.current++, at, kind, source, text, times: 1 }];
      return added.length > KEEP ? added.slice(added.length - KEEP) : added;
    });
  }, []);
  const [standing, setStanding] = useState<ReadonlyMap<string, Standing>>(new Map());
  const runs = useRef(new Map<string, (() => void)[]>()).current;
  const standingRef = useRef(standing);
  standingRef.current = standing;
  const raise = useCallback(
    (key: string, kind: ConsoleKind, source: string, text: string, labels: string[]) => {
      const id = next.current++;
      setEntries((prev) => {
        const added = [...prev, { id, at: Date.now(), kind, source, text, times: 1, notice: key }];
        return added.length > KEEP ? added.slice(added.length - KEEP) : added;
      });
      setStanding((m) => new Map(m).set(key, { entry: id, labels }));
    },
    [],
  );
  const settle = useCallback((key: string) => {
    setStanding((m) => {
      if (!m.has(key)) return m;
      const n = new Map(m);
      n.delete(key);
      return n;
    });
  }, []);
  // Clear keeps the notices that still hold, so their buttons stay at hand.
  const clear = useCallback(
    () =>
      setEntries((prev) =>
        prev.filter((e) => e.notice !== undefined && standingRef.current.get(e.notice)?.entry === e.id),
      ),
    [],
  );
  const kindsKey = (kinds ?? CONSOLE_KINDS).join();
  const shown = useMemo(
    () => new Set(CONSOLE_KINDS.filter((k) => kindsKey.split(",").includes(k))),
    [kindsKey],
  );
  const store = useMemo(
    () => ({
      on,
      kinds: shown,
      checks: on && checks,
      entries,
      post: on ? post : OFF.post,
      clear,
      standing,
      raise,
      settle,
      runs,
    }),
    [on, shown, checks, entries, post, clear, standing, raise, settle, runs],
  );
  return (
    <ConsoleContext.Provider value={store}>
      {on && agents && shown.has("agent") && <AgentActivity post={post} />}
      {children}
    </ConsoleContext.Provider>
  );
}

/**
 * Purpose: the console for the map tools: `on` (send messages to the console, not over the map) and `post`; and
 * `checks`, when the tools' checks are listed in the console instead of under the bell.
 * Outside a MessageConsoleProvider the console is off.
 */
export function useMessageConsole(): Pick<Store, "on" | "post" | "kinds" | "checks"> {
  return useContext(ConsoleContext) ?? OFF;
}

/**
 * Purpose: show a notice that holds while its condition does (results out of date, a save that clashed) in the
 * console, with its buttons, instead of as a banner. The line is added each time the text changes; its buttons
 * work until the text becomes null or the caller goes away.
 * Inputs: a key naming the notice, its kind, source, text (null when it does not hold) and buttons.
 * Output: true when the console shows it (on, and its kind shown), so the caller leaves out its own banner;
 * false when the caller shows the banner as before.
 */
export function useConsoleNotice(
  key: string,
  kind: ConsoleKind,
  source: string,
  text: string | null | undefined,
  actions: readonly ConsoleAction[] = [],
): boolean {
  const store = useContext(ConsoleContext);
  const taken = Boolean(store?.on && store.kinds.has(kind));
  const raise = store?.raise;
  const settle = store?.settle;
  const runs = store?.runs;
  const labels = actions.map((a) => (a.primary ? "!" : "") + a.label).join("\n");
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => {
    if (!runs) return;
    runs.set(
      key,
      latest.current.map((_, i) => () => latest.current[i]?.run()),
    );
  });
  useEffect(() => {
    if (!taken || !text || !raise || !settle) return;
    raise(key, kind, source, text, labels ? labels.split("\n") : []);
    return () => settle(key);
  }, [taken, key, kind, source, text, labels, raise, settle]);
  return taken;
}

/**
 * Purpose: send a message that a tool shows while it holds (a hint, a status) to the console each time it
 * changes to a new text. Nothing is sent while the console is off or the text is null. Output: true when the
 * console shows the kind, so the caller can leave out its own note.
 */
export function useConsoleMessage(
  kind: ConsoleKind,
  source: string,
  text: string | null | undefined,
): boolean {
  const { on, post, kinds } = useMessageConsole();
  useEffect(() => {
    if (on && text) post(kind, source, text);
  }, [on, post, kind, source, text]);
  return on && kinds.has(kind);
}

/**
 * Purpose: a notice that is a line in the console when the console takes it (useConsoleNotice), else its banner
 * (`children`) as before. Mount it while the notice holds; its buttons go when it unmounts.
 */
export function ConsoleNotice({
  id,
  kind,
  source,
  text,
  actions,
  children,
}: {
  id: string;
  kind: ConsoleKind;
  source: string;
  text: string;
  actions?: readonly ConsoleAction[];
  children?: ReactNode;
}) {
  const taken = useConsoleNotice(id, kind, source, text, actions);
  return taken ? null : <>{children}</>;
}

/** One action of a connected agent, as `GET /api/agents/activity` gives it. */
interface AgentAction {
  id: string;
  action: "connected" | "scenario_created" | "scenario_changed" | "scenario_deleted";
  client: string | null;
  tool: string | null;
  name: string | null;
}

const AGENT_TEXT: Record<AgentAction["action"], MessageKey> = {
  connected: "console.agent.connected",
  scenario_created: "console.agent.created",
  scenario_changed: "console.agent.changed",
  scenario_deleted: "console.agent.deleted",
};

/** Purpose: the line the console shows for an agent's action. */
export function agentLine(a: AgentAction): { source: string; text: string } {
  const client = a.client || tNow("console.agent.unnamed");
  return { source: client, text: tNow(AGENT_TEXT[a.action], { client, name: a.name ?? "" }) };
}

/**
 * Purpose: follow what the person's connected AI agents (MCP) do and post it to the console. Starts from now:
 * what agents did before the page opened is in Connected agents. Stops asking when the server says no (agents
 * switched off, or not allowed).
 */
function AgentActivity({ post }: { post: Store["post"] }) {
  useEffect(() => {
    let after: string | null = null;
    let timer = 0;
    let alive = true;
    const ask = async () => {
      try {
        const res = await fetch(`/api/agents/activity${after ? `?after=${after}` : ""}`, {
          credentials: "same-origin",
        });
        // Agents are off here, or this person may not use them: stop asking.
        if (res.status === 401 || res.status === 403 || res.status === 404) return;
        if (res.ok) {
          const r = (await res.json()) as { latest: string; items: AgentAction[] };
          if (!alive) return;
          for (const a of r.items) {
            if (!(a.action in AGENT_TEXT)) continue;
            const { source, text } = agentLine(a);
            post("agent", source, text);
          }
          after = r.latest;
        }
      } catch {
        // Offline for a moment: ask again later.
      }
      if (alive) timer = window.setTimeout(() => void ask(), AGENT_POLL_MS);
    };
    void ask();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [post]);
  return null;
}

const TAG: Record<ConsoleKind, { label: MessageKey; dot: string; ink: string }> = {
  tool: { label: "console.tag.tool", dot: "bg-slate-500", ink: "text-slate-700" },
  suggestion: { label: "console.tag.suggestion", dot: "bg-blue-700", ink: "text-blue-800" },
  warning: { label: "console.tag.warning", dot: "bg-amber-600", ink: "text-amber-800" },
  system: { label: "console.tag.system", dot: "bg-slate-900", ink: "text-slate-900" },
  error: { label: "console.tag.error", dot: "bg-red-600", ink: "text-red-700" },
  agent: { label: "console.tag.agent", dot: "bg-violet-600", ink: "text-violet-700" },
};

const OPEN_KEY = "mobsimlab.console.open";
const TAB_KEY = "mobsimlab.console.tab";
type Tab = "messages" | "checks" | "comments";

function storedTab(): Tab {
  try {
    const v = localStorage.getItem(TAB_KEY);
    return v === "checks" || v === "comments" ? v : "messages";
  } catch {
    return "messages";
  }
}

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the console opens as it was by default next time.
  }
}

function storedOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) !== "0";
  } catch {
    return true;
  }
}

/**
 * Purpose: the message console docked under the map: the messages of the kinds chosen in App settings, newest at
 * the bottom, with the time, kind and source of each. Clear empties it; the arrow folds it to its header line.
 * With checks and comments in the console (App settings), a Checks tab lists the live checks of every tool and a
 * Comments tab the new comments (`comments`, left out where there are none to follow), as the bell did.
 * Renders nothing while the console is off.
 */
export function MessageConsole({ comments }: { comments?: CommentNoticeProps } = {}) {
  const { t, tn, language } = useI18n();
  const store = useContext(ConsoleContext);
  const [open, setOpen] = useState(storedOpen);
  const [picked, setPicked] = useState(storedTab);
  const tab: Tab = !store?.checks || (picked === "comments" && !comments) ? "messages" : picked;
  const fresh = comments?.notices.total ?? 0;
  const checks = useCheckCounts();
  const ids = useId();
  const list = useRef<HTMLOListElement>(null);
  const shown = useMemo(() => (store ? store.entries.filter((e) => store.kinds.has(e.kind)) : []), [store]);
  const newest = shown[shown.length - 1];
  // Keep the newest line in view, as a console does.
  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [newest?.id, newest?.times, open, tab]);
  if (!store?.on) return null;
  const toggle = () => {
    setOpen(!open);
    remember(OPEN_KEY, open ? "0" : "1");
  };
  const choose = (next: Tab) => {
    setPicked(next);
    remember(TAB_KEY, next);
    if (!open) {
      setOpen(true);
      remember(OPEN_KEY, "1");
    }
  };
  const problems = checks.errors + checks.warnings;
  const tabClass = (on: boolean) =>
    `inline-flex min-h-8 items-center gap-1.5 rounded px-2 text-sm font-semibold ${on ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:bg-slate-100"}`;
  const time = (at: number) =>
    new Date(at).toLocaleTimeString(language, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      numberingSystem: "latn",
    });
  return (
    <section
      aria-label={t("console.title")}
      data-testid="message-console"
      className={`flex shrink-0 flex-col border-t border-slate-300 bg-white ${open ? "h-52 max-h-[40%]" : ""}`}
    >
      <div className="flex min-h-9 shrink-0 items-center gap-2 border-b border-slate-200 bg-slate-50 ps-3 pe-1 text-sm">
        {store.checks ? (
          <div role="tablist" aria-label={t("console.title")} className="-ms-2 flex items-center gap-1">
            <button
              type="button"
              role="tab"
              id={`${ids}-messages`}
              aria-selected={tab === "messages"}
              aria-controls={`${ids}-messages-panel`}
              className={tabClass(tab === "messages")}
              onClick={() => choose("messages")}
            >
              {t("console.title")}
              <span className="rounded-full bg-slate-200 px-2 text-xs font-normal text-slate-700 tabular-nums">
                {shown.length}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              id={`${ids}-checks`}
              data-tour="checks"
              aria-selected={tab === "checks"}
              aria-controls={`${ids}-checks-panel`}
              aria-label={
                problems > 0
                  ? t("checks.menuCount", { errors: checks.errors, warnings: checks.warnings })
                  : t("checks.menu")
              }
              className={tabClass(tab === "checks")}
              onClick={() => choose("checks")}
            >
              {t("checks.menu")}
              <span
                className={`rounded-full px-2 text-xs font-normal tabular-nums ${checks.errors > 0 ? "bg-red-600 text-white" : checks.warnings > 0 ? "bg-amber-500 text-white" : "bg-slate-200 text-slate-700"}`}
              >
                {problems}
              </span>
            </button>
            {comments && (
              <button
                type="button"
                role="tab"
                id={`${ids}-comments`}
                aria-selected={tab === "comments"}
                aria-controls={`${ids}-comments-panel`}
                aria-label={fresh > 0 ? tn("comments.newCount", fresh) : t("console.comments")}
                className={tabClass(tab === "comments")}
                onClick={() => choose("comments")}
              >
                {t("console.comments")}
                <span
                  className={`rounded-full px-2 text-xs font-normal tabular-nums ${fresh > 0 ? "bg-blue-600 text-white" : "bg-slate-200 text-slate-700"}`}
                >
                  {fresh > 99 ? "99+" : fresh}
                </span>
              </button>
            )}
          </div>
        ) : (
          <>
            <h2 className="m-0 text-sm font-semibold">{t("console.title")}</h2>
            <span className="rounded-full bg-slate-200 px-2 text-xs text-slate-700 tabular-nums">
              {shown.length}
            </span>
          </>
        )}
        <span className="flex-1" />
        {open && tab === "messages" && (
          <button
            type="button"
            className="btn btn-ghost min-h-8 px-2 text-sm"
            onClick={store.clear}
            disabled={store.entries.length === 0}
          >
            {t("console.clear")}
          </button>
        )}
        <button
          type="button"
          className="btn btn-ghost min-h-8 min-w-8 px-0"
          aria-expanded={open}
          aria-label={open ? t("console.hide") : t("console.show")}
          title={open ? t("console.hide") : t("console.show")}
          onClick={toggle}
        >
          <span aria-hidden="true">{open ? "▾" : "▴"}</span>
        </button>
      </div>
      {open && tab === "checks" && (
        <div
          role="tabpanel"
          id={`${ids}-checks-panel`}
          aria-labelledby={`${ids}-checks`}
          className="min-h-0 flex-1 overflow-y-auto pb-1"
        >
          <CheckList />
        </div>
      )}
      {open && tab === "comments" && comments && (
        <div
          role="tabpanel"
          id={`${ids}-comments-panel`}
          aria-labelledby={`${ids}-comments`}
          className="min-h-0 flex-1 overflow-y-auto pb-1"
        >
          {comments.notices.comments.length === 0 ? (
            <p className="px-3 py-2 text-sm text-slate-500">{t("console.noComments")}</p>
          ) : (
            <>
              <div className="flex justify-end px-3 pt-1">
                <button
                  type="button"
                  className="rounded px-1.5 py-0.5 text-xs text-blue-700 hover:bg-slate-100"
                  onClick={() => comments.notices.markRead({ all: true })}
                >
                  {t("comments.markAllRead")}
                </button>
              </div>
              <CommentNoticeList {...comments} />
            </>
          )}
        </div>
      )}
      {open && tab === "messages" && (
        <ol
          ref={list}
          {...(store.checks ? { id: `${ids}-messages-panel` } : {})}
          role="log"
          aria-live="polite"
          aria-label={t("console.title")}
          className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0 text-[13px]"
        >
          {shown.length === 0 && <li className="px-3 py-2 text-slate-500">{t("console.empty")}</li>}
          {shown.map((e) => {
            const tag = TAG[e.kind];
            return (
              <li
                key={e.id}
                className={`grid grid-cols-[auto_1fr] items-baseline gap-x-2 border-b border-slate-100 px-3 py-1 sm:grid-cols-[auto_7rem_8rem_1fr] ${e.kind === "error" ? "bg-red-50" : ""}`}
              >
                <span className="font-mono text-xs whitespace-nowrap text-slate-500 tabular-nums">
                  {time(e.at)}
                </span>
                <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${tag.ink}`}>
                  <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${tag.dot}`} />
                  {t(tag.label)}
                </span>
                <span className="hidden truncate text-slate-500 sm:block">{e.source}</span>
                <span className="col-span-2 text-slate-800 sm:col-span-1">
                  {e.text}
                  {e.times > 1 && (
                    <span className="ms-1.5 text-xs text-slate-500 tabular-nums">×{e.times}</span>
                  )}
                  {e.notice !== undefined && store.standing.get(e.notice)?.entry === e.id && (
                    <span className="ms-2 inline-flex flex-wrap gap-1.5 align-middle">
                      {store.standing.get(e.notice)!.labels.map((l, i) => (
                        <button
                          key={i}
                          type="button"
                          className={`btn min-h-7 px-2 py-0 text-xs ${l.startsWith("!") ? "btn-pri" : ""}`}
                          onClick={() => store.runs.get(e.notice!)?.[i]?.()}
                        >
                          {l.startsWith("!") ? l.slice(1) : l}
                        </button>
                      ))}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
