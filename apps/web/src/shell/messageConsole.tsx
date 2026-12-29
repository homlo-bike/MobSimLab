import {
  createContext,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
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
import { JobLines, useRunningJobs } from "./jobs";
import { useScrollFade } from "./scrollFade";
import { tNow, useI18n } from "../i18n/i18n";
import { backgroundHeaders } from "../session/api";
import { onWebLog, type WebLogEntry, type WebLogLevel } from "../logging/logger";
import type { MessageKey } from "../i18n/messages";
import { type CheckFilter, CheckList, useCheckCounts } from "./CheckList";
import { CommentsTab, type CommentsTabProps } from "../features/comments/CommentsTab";
import type { AgentChat } from "../features/agent-chat/chat";
import { AgentChatPanel } from "../features/agent-chat/AgentChatPanel";

/** The kinds of message the console shows, in the order App settings lists them. */
export const CONSOLE_KINDS = ["tool", "suggestion", "warning", "system", "error", "agent"] as const;
/** A kind of message App settings lets the planner pick. */
export type MessageKind = (typeof CONSOLE_KINDS)[number];
/** A kind of console line: a message, or a log line of the server or the web app (App settings → Show logs). */
export type ConsoleKind = MessageKind | "log";

/** Where a log line was written, and at what level. */
export interface LogMark {
  origin: "web" | "server";
  level: WebLogLevel;
}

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
  /** A log line's origin and level. */
  log?: LogMark;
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
/** How often the console asks the server for its new log lines, while logs are shown. */
const LOG_POLL_MS = 3_000;
/** The server's lines shown when the console starts following them; older ones are left out. */
const LOG_BACKLOG = 20;

interface Store {
  /** The console is switched on in App settings: the tools send their messages here instead of over the map. */
  on: boolean;
  kinds: ReadonlySet<ConsoleKind>;
  entries: readonly ConsoleEntry[];
  post: (kind: ConsoleKind, source: string, text: string, log?: LogMark) => void;
  clear: () => void;
  /** The notices that hold now, by key. */
  standing: ReadonlyMap<string, Standing>;
  raise: (key: string, kind: ConsoleKind, source: string, text: string, labels: string[]) => void;
  settle: (key: string) => void;
  /** What each notice's buttons do, by key: kept current on every render, without redrawing the console. */
  runs: Map<string, (() => void)[]>;
}

const ConsoleContext = createContext<Store | null>(null);

const OFF: Pick<Store, "on" | "post" | "kinds"> = { on: false, post: () => {}, kinds: new Set() };

/** Time-of-day formatters by language. */
const timeFormats = new Map<string, Intl.DateTimeFormat>();

/**
 * Purpose: one formatter of the rows' times for a language: toLocaleTimeString made a new one for every row, a
 * sixth of a second for a full console on every change of the railway (17 Dec).
 */
function timeFormatFor(language: string): Intl.DateTimeFormat {
  let f = timeFormats.get(language);
  if (!f) {
    f = new Intl.DateTimeFormat(language, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      numberingSystem: "latn",
    });
    timeFormats.set(language, f);
  }
  return f;
}

/**
 * Purpose: keep the messages of the map tools and connected agents for the message console (App settings), so
 * they stay readable after they change instead of floating over the map. The history lasts while the page is
 * open, across projects and tabs.
 * Inputs: whether the console is on, the kinds it shows (all when absent), whether to follow what the
 * person's AI agents do (they may use agents and the console shows that kind), and whether it shows the log
 * lines of the server and the web app (off when absent).
 */
export function MessageConsoleProvider({
  on,
  kinds,
  agents,
  logs = false,
  children,
}: {
  on: boolean;
  kinds: readonly MessageKind[] | undefined;
  agents: boolean;
  logs?: boolean;
  children: ReactNode;
}) {
  const [entries, setEntries] = useState<readonly ConsoleEntry[]>([]);
  const next = useRef(1);
  const post = useCallback((kind: ConsoleKind, source: string, text: string, log?: LogMark) => {
    const at = Date.now();
    setEntries((prev) => {
      const last = prev[prev.length - 1];
      // The same message again (a tool picked twice, the same click refused twice) adds up on its line.
      if (
        last &&
        last.kind === kind &&
        last.source === source &&
        last.text === text &&
        last.log?.origin === log?.origin &&
        last.log?.level === log?.level
      )
        return [...prev.slice(0, -1), { ...last, at, times: last.times + 1 }];
      const added = [
        ...prev,
        { id: next.current++, at, kind, source, text, times: 1, ...(log ? { log } : {}) },
      ];
      return added.length > KEEP ? added.slice(added.length - KEEP) : added;
    });
  }, []);
  const [standing, setStanding] = useState<ReadonlyMap<string, Standing>>(new Map());
  const runs = useRef(new Map<string, (() => void)[]>()).current;
  const standingRef = useRef(standing);
  standingRef.current = standing;
  const raise = useCallback(
    (key: string, kind: ConsoleKind, source: string, text: string, labels: string[]) => {
      // A notice still standing that changes its text (a count going up) changes its line, not adds another.
      const held = standingRef.current.get(key)?.entry;
      if (held !== undefined) {
        const at = Date.now();
        setEntries((prev) =>
          prev.some((e) => e.id === held)
            ? prev.map((e) => (e.id === held ? { ...e, at, kind, source, text } : e))
            : [...prev, { id: held, at, kind, source, text, times: 1, notice: key }].slice(-KEEP),
        );
        setStanding((m) => new Map(m).set(key, { entry: held, labels }));
        return;
      }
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
  const kindsKey = (kinds ?? CONSOLE_KINDS).join() + (logs ? ",log" : "");
  const shown = useMemo(
    () =>
      new Set<ConsoleKind>([...CONSOLE_KINDS, "log" as const].filter((k) => kindsKey.split(",").includes(k))),
    [kindsKey],
  );
  const store = useMemo(
    () => ({
      on,
      kinds: shown,
      entries,
      post: on ? post : OFF.post,
      clear,
      standing,
      raise,
      settle,
      runs,
    }),
    [on, shown, entries, post, clear, standing, raise, settle, runs],
  );
  return (
    <ConsoleContext.Provider value={store}>
      {on && agents && shown.has("agent") && <AgentActivity post={post} />}
      {on && logs && <LogFeed post={post} />}
      {children}
    </ConsoleContext.Provider>
  );
}

/**
 * Purpose: the console, the one place the app tells the planner things: `on` (App settings) and `post`. While it is
 * off nothing is shown. Outside a MessageConsoleProvider the console is off.
 */
export function useMessageConsole(): Pick<Store, "on" | "post" | "kinds"> {
  return useContext(ConsoleContext) ?? OFF;
}

/** Purpose: the console's lines while it is on (empty while it is off or outside a MessageConsoleProvider). */
export function useConsoleEntries(): readonly ConsoleEntry[] {
  const store = useContext(ConsoleContext);
  return store?.on ? store.entries : NONE;
}
const NONE: readonly ConsoleEntry[] = [];

/**
 * Purpose: show a notice that holds while its condition does (results out of date, a save that clashed) in the
 * console, with its buttons. The line is added each time the text changes; its buttons work until the text
 * becomes null or the caller goes away. Nothing is shown while the console is off or the kind is hidden.
 * Inputs: a key naming the notice, its kind, source, text (null when it does not hold) and buttons.
 */
export function useConsoleNotice(
  key: string,
  kind: ConsoleKind,
  source: string,
  text: string | null | undefined,
  actions: readonly ConsoleAction[] = [],
): void {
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
    if (!taken || !text || !raise) return;
    raise(key, kind, source, text, labels ? labels.split("\n") : []);
  }, [taken, key, kind, source, text, labels, raise]);
  // Settled when it no longer holds, not on each change of its text (that changes its line in place).
  const holds = taken && !!text;
  useEffect(() => {
    if (!holds || !settle) return;
    return () => settle(key);
  }, [holds, key, settle]);
}

/**
 * Purpose: send a message that a tool shows while it holds (a hint, a status) to the console each time it
 * changes to a new text. Nothing is sent while the console is off or the text is null.
 */
export function useConsoleMessage(kind: ConsoleKind, source: string, text: string | null | undefined): void {
  const { on, post } = useMessageConsole();
  useEffect(() => {
    if (on && text) post(kind, source, text);
  }, [on, post, kind, source, text]);
}

/**
 * Purpose: `useConsoleMessage` as a part of the page, for a message that a panel says while it holds (an error, a
 * status): the panel renders this where it showed the message. Renders nothing.
 */
export function ConsoleLine({
  kind,
  source,
  text,
}: {
  kind: ConsoleKind;
  source: string;
  text: string | null | undefined;
}) {
  useConsoleMessage(kind, source, text);
  return null;
}

/**
 * Purpose: `useConsoleNotice` as a part of the page: a line in the console, with its buttons, while it is mounted.
 * Renders nothing.
 */
export function ConsoleNotice({
  id,
  kind,
  source,
  text,
  actions,
}: {
  id: string;
  kind: ConsoleKind;
  source: string;
  text: string;
  actions?: readonly ConsoleAction[];
}) {
  useConsoleNotice(id, kind, source, text, actions);
  return null;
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
          ...backgroundHeaders(),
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

/** One line of the server's log, as `GET /api/logs/recent` gives it. */
interface ServerLogLine {
  seq: number;
  level: WebLogLevel;
  origin: string;
  module: string | null;
  message: string;
}

/**
 * Purpose: show the log lines of the web app (at its level, App settings) and of the server (at the server's
 * level; an administrator sees every line, others the lines of their own requests) in the console, so a planner
 * can debug the server from the browser. Starts with the server's latest lines; stops asking the server when it
 * says no.
 */
function LogFeed({ post }: { post: Store["post"] }) {
  useEffect(() => {
    // A line may be written while the page draws: it is posted just after.
    let waiting: WebLogEntry[] = [];
    let flush = 0;
    const stop = onWebLog((e) => {
      waiting.push(e);
      flush ||= window.setTimeout(() => {
        flush = 0;
        const lines = waiting;
        waiting = [];
        for (const l of lines) post("log", l.module ?? "web", l.message, { origin: "web", level: l.level });
      }, 0);
    });
    return () => {
      stop();
      window.clearTimeout(flush);
    };
  }, [post]);
  useEffect(() => {
    let after: number | null = null;
    let timer = 0;
    let alive = true;
    const ask = async () => {
      if (typeof document === "undefined" || !document.hidden || after === null) {
        try {
          const res = await fetch(`/api/logs/recent${after !== null ? `?after=${after}` : ""}`, {
            credentials: "same-origin",
            ...backgroundHeaders(),
          });
          // Signed out, not allowed, or a server without the endpoint (the static viewer): stop asking.
          if (res.status === 401 || res.status === 403 || res.status === 404) return;
          if (res.ok) {
            const r = (await res.json()) as { latest: number; items: ServerLogLine[] };
            if (!alive) return;
            const items = after === null ? r.items.slice(-LOG_BACKLOG) : r.items;
            for (const l of items)
              post("log", l.module ?? l.origin, l.message, { origin: "server", level: l.level });
            after = r.latest;
          }
        } catch {
          // Offline for a moment: ask again later.
        }
      }
      if (alive) timer = window.setTimeout(() => void ask(), LOG_POLL_MS);
    };
    void ask();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [post]);
  return null;
}

/** The colour of a log line's level. */
const LEVEL_INK: Record<WebLogLevel, string> = {
  trace: "text-slate-500",
  debug: "text-slate-600",
  info: "text-teal-800",
  warn: "text-amber-800",
  error: "text-red-700",
  critical: "text-red-800",
};

const TAG: Record<ConsoleKind, { label: MessageKey; dot: string; ink: string }> = {
  tool: { label: "console.tag.tool", dot: "bg-slate-500", ink: "text-slate-700" },
  suggestion: { label: "console.tag.suggestion", dot: "bg-blue-700", ink: "text-blue-800" },
  warning: { label: "console.tag.warning", dot: "bg-amber-600", ink: "text-amber-800" },
  system: { label: "console.tag.system", dot: "bg-slate-900", ink: "text-slate-900" },
  error: { label: "console.tag.error", dot: "bg-red-600", ink: "text-red-700" },
  agent: { label: "console.tag.agent", dot: "bg-violet-600", ink: "text-violet-700" },
  log: { label: "console.tag.log", dot: "bg-teal-700", ink: "text-teal-800" },
};

const OPEN_KEY = "mobsimlab.console.open";
const TAB_KEY = "mobsimlab.console.tab";
const HEIGHT_KEY = "mobsimlab.console.height";
/** The console's height when it opens the first time, and the least and most it can be dragged to, px. */
export const CONSOLE_HEIGHT = 208;
const MIN_HEIGHT = 96;
/** The most of the space above it the console can take: the map or the tab keeps the rest. */
const MAX_SHARE = 0.85;
/**
 * The most on a phone (narrower than Tailwind's `sm`, 640 px): there the map shares its height with the bottom
 * sheet, so the console keeps to the share it had before it could be resized and the map keeps most of the screen.
 */
const PHONE_MAX_SHARE = 0.4;
/**
 * The most on a phone with the Agents tab open: the chat needs its filter, a few messages and the box to write,
 * which do not fit in the share above, so the map keeps a quarter while the person chats, and the console is at
 * least 24rem tall (or that share) however short it was left; on wider screens at least 20rem (or 85%).
 */
const PHONE_CHAT_MAX_SHARE = 0.75;
const PHONE_WIDTH = 640;

/** Purpose: the most of the space above it the console can take on this screen, with the Agents tab open or not. */
function maxShare(chat: boolean): number {
  if (typeof window === "undefined" || window.innerWidth >= PHONE_WIDTH) return MAX_SHARE;
  return chat ? PHONE_CHAT_MAX_SHARE : PHONE_MAX_SHARE;
}
/** How far one press of an arrow key moves the console's edge, px. */
const HEIGHT_STEP = 24;

/** Purpose: the console's height as it was left, px. */
function storedHeight(): number {
  try {
    const v = Number(localStorage.getItem(HEIGHT_KEY));
    return Number.isFinite(v) && v >= MIN_HEIGHT ? v : CONSOLE_HEIGHT;
  } catch {
    return CONSOLE_HEIGHT;
  }
}
type Tab = "messages" | "checks" | "comments" | "agents";

function storedTab(): Tab {
  try {
    const v = localStorage.getItem(TAB_KEY);
    return v === "checks" || v === "comments" || v === "agents" ? v : "messages";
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

/** Purpose: whether the console is open: as it was left, else folded on a phone and open on a wider screen. */
function storedOpen(): boolean {
  const phone = typeof window !== "undefined" && window.innerWidth < PHONE_WIDTH;
  try {
    const v = localStorage.getItem(OPEN_KEY);
    return v === null ? !phone : v !== "0";
  } catch {
    return !phone;
  }
}

/**
 * Purpose: the message console docked under the map: the messages of the kinds chosen in App settings, newest at
 * the bottom, with the time, kind and source of each. Clear empties it; the arrow folds it to its header line; its
 * top edge is dragged (or moved with the arrow keys) to make it taller or shorter, and the height is kept.
 * A Checks tab lists the live checks of every tool and a Comments tab every comment thread of the open project and
 * the new comments of the person's other projects (`comments`, left out where there are none to follow).
 * Renders nothing while the console is off.
 */
export function MessageConsole({
  comments,
  agentChat,
}: {
  comments?: CommentsTabProps;
  /** The person's chat with their agents in the project (the Agents tab), when they have one. */
  agentChat?: AgentChat | null;
} = {}) {
  const { t, tn, language } = useI18n();
  const store = useContext(ConsoleContext);
  const [open, setOpen] = useState(storedOpen);
  const [height, setHeight] = useState(storedHeight);
  const box = useRef<HTMLElement>(null);
  const [picked, setPicked] = useState(storedTab);
  const tab: Tab =
    (picked === "comments" && !comments) || (picked === "agents" && !agentChat) ? "messages" : picked;
  // The chat is asked for news more often while its tab is open, and what it shows counts as seen.
  const chatOpen = open && tab === "agents";
  const setChatOpen = agentChat?.setOpen;
  useEffect(() => setChatOpen?.(chatOpen), [setChatOpen, chatOpen]);
  const fresh = comments?.notices.total ?? 0;
  const mentioned = comments?.notices.mentions ?? 0;
  const checks = useCheckCounts();
  const [checkFilter, setCheckFilter] = useState<CheckFilter>("all");
  const ids = useId();
  const list = useRef<HTMLOListElement>(null);
  const shown = useMemo(() => (store ? store.entries.filter((e) => store.kinds.has(e.kind)) : []), [store]);
  const newest = shown[shown.length - 1];
  const jobs = useRunningJobs();
  const tabStrip = useScrollFade(tab);
  // Keep the newest line in view, as a console does.
  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [newest?.id, newest?.times, jobs.length, open, tab]);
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
  // The most the console can be: a share of the space it and what is above it have.
  const tallest = () => {
    const room = box.current?.parentElement?.clientHeight ?? 0;
    return room > 0 ? Math.max(MIN_HEIGHT, Math.floor(room * maxShare(chatOpen))) : Number.POSITIVE_INFINITY;
  };
  const resize = (h: number) => {
    const next = Math.round(Math.min(tallest(), Math.max(MIN_HEIGHT, h)));
    setHeight(next);
    remember(HEIGHT_KEY, String(next));
  };
  const drag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const startY = e.clientY;
    const startH = box.current?.getBoundingClientRect().height ?? height;
    handle.setPointerCapture?.(e.pointerId);
    const move = (m: PointerEvent) => resize(startH + (startY - m.clientY));
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };
  const keyResize = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const by =
      e.key === "ArrowUp"
        ? HEIGHT_STEP
        : e.key === "ArrowDown"
          ? -HEIGHT_STEP
          : e.key === "PageUp"
            ? 4 * HEIGHT_STEP
            : e.key === "PageDown"
              ? -4 * HEIGHT_STEP
              : 0;
    if (e.key === "Home") resize(MIN_HEIGHT);
    else if (e.key === "End") resize(tallest());
    else if (by) resize(height + by);
    else return;
    e.preventDefault();
  };
  const problems = checks.errors + checks.warnings;
  const tabClass = (on: boolean) =>
    `inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded px-2 text-sm font-semibold whitespace-nowrap ${on ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:bg-slate-100"}`;
  const timeFormat = timeFormatFor(language);
  const time = (at: number) => timeFormat.format(new Date(at));
  return (
    <section
      ref={box}
      aria-label={t("console.title")}
      data-testid="message-console"
      className={`relative flex shrink-0 flex-col border-t border-slate-300 bg-white ${!open ? "" : chatOpen ? "max-h-[75%] min-h-[min(24rem,75%)] sm:max-h-[85%] sm:min-h-[min(20rem,85%)]" : "max-h-[40%] sm:max-h-[85%]"}`}
      style={open ? { height } : undefined}
    >
      {open && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={t("console.resize")}
          title={t("console.resize")}
          aria-valuemin={MIN_HEIGHT}
          aria-valuenow={height}
          tabIndex={0}
          data-testid="console-resize"
          className="absolute inset-x-0 -top-1.5 z-10 h-3 cursor-row-resize touch-none focus-visible:bg-blue-500/40 hover:bg-blue-500/20"
          onPointerDown={drag}
          onKeyDown={keyResize}
        />
      )}
      <div className="flex min-h-9 shrink-0 items-center gap-2 border-b border-slate-200 bg-slate-50 ps-3 pe-1 text-sm">
        <div
          ref={tabStrip}
          role="tablist"
          aria-label={t("console.title")}
          className="scroll-fade -ms-2 flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
        >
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
              {shown.length + jobs.length}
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
              aria-label={
                fresh > 0
                  ? `${tn("comments.newCount", fresh)}${mentioned > 0 ? `, ${tn("comments.mentionCount", mentioned)}` : ""}`
                  : t("console.comments")
              }
              className={tabClass(tab === "comments")}
              onClick={() => choose("comments")}
            >
              {t("console.comments")}
              <span
                className={`rounded-full px-2 text-xs font-normal tabular-nums ${fresh > 0 ? "bg-blue-600 text-white" : "bg-slate-200 text-slate-700"}`}
              >
                {fresh > 99 ? "99+" : fresh}
              </span>
              {mentioned > 0 && (
                <span
                  className="rounded-full bg-amber-500 px-2 text-xs font-normal text-white tabular-nums"
                  data-testid="console-comments-mentions"
                >
                  @{mentioned > 99 ? "99+" : mentioned}
                </span>
              )}
            </button>
          )}
          {agentChat && (
            <button
              type="button"
              role="tab"
              id={`${ids}-agents`}
              aria-selected={tab === "agents"}
              aria-controls={`${ids}-agents-panel`}
              aria-label={
                agentChat.unseen > 0
                  ? `${t(agentChat.shared ? "agentChat.newCountShared" : "agentChat.newCount", {
                      count: agentChat.unseen,
                    })}${agentChat.unseenMentions > 0 ? `, ${t("agentChat.mentionCount", { count: agentChat.unseenMentions })}` : ""}`
                  : t(agentChat.shared ? "agentChat.tabShared" : "agentChat.tab")
              }
              className={`${tabClass(tab === "agents")} ${agentChat.unseenMentions > 0 ? "text-amber-800" : agentChat.unseen > 0 ? "text-violet-800" : ""}`}
              onClick={() => choose("agents")}
              data-testid="console-agents-tab"
            >
              {t(agentChat.shared ? "agentChat.tabShared" : "agentChat.tab")}
              <span
                className={`rounded-full px-2 text-xs font-normal tabular-nums ${agentChat.unseen > 0 ? "bg-violet-600 text-white" : "bg-slate-200 text-slate-700"}`}
              >
                {agentChat.unseen > 99 ? "99+" : agentChat.unseen}
              </span>
              {agentChat.unseenMentions > 0 && (
                <span
                  className="rounded-full bg-amber-500 px-2 text-xs font-normal text-white tabular-nums"
                  data-testid="console-agents-mentions"
                >
                  @{agentChat.unseenMentions > 99 ? "99+" : agentChat.unseenMentions}
                </span>
              )}
            </button>
          )}
        </div>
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
      {open && tab === "agents" && agentChat && (
        <div
          role="tabpanel"
          id={`${ids}-agents-panel`}
          aria-labelledby={`${ids}-agents`}
          className="flex min-h-0 flex-1 flex-col"
        >
          <AgentChatPanel chat={agentChat} />
        </div>
      )}
      {open && tab === "checks" && (
        <div
          role="tabpanel"
          id={`${ids}-checks-panel`}
          aria-labelledby={`${ids}-checks`}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="shrink-0 border-b border-slate-200 px-3 py-1">
            <div className="seg w-fit max-w-full text-xs" role="radiogroup" aria-label={t("checks.menu")}>
              {(["all", "error", "warning"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  role="radio"
                  aria-checked={checkFilter === f}
                  onClick={() => setCheckFilter(f)}
                >
                  {t(`checks.filter.${f}`)}
                </button>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto pb-1">
            <CheckList filter={checkFilter} />
          </div>
        </div>
      )}
      {open && tab === "comments" && comments && (
        <div
          role="tabpanel"
          id={`${ids}-comments-panel`}
          aria-labelledby={`${ids}-comments`}
          className="min-h-0 flex-1 overflow-y-auto pb-1"
        >
          <CommentsTab {...comments} />
        </div>
      )}
      {open && tab === "messages" && (
        <ol
          ref={list}
          id={`${ids}-messages-panel`}
          role="log"
          aria-live="polite"
          aria-label={t("console.title")}
          className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0 text-[13px]"
        >
          {shown.length === 0 && jobs.length === 0 && (
            <li className="px-3 py-2 text-slate-500">{t("console.empty")}</li>
          )}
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
                  {e.log ? (
                    <>
                      {t(e.log.origin === "server" ? "console.tag.serverLog" : "console.tag.webLog")}
                      <span className={`font-mono ${LEVEL_INK[e.log.level] ?? ""}`}>
                        {e.log.level.toUpperCase()}
                      </span>
                    </>
                  ) : (
                    t(tag.label)
                  )}
                </span>
                <span className="hidden truncate text-slate-500 sm:block">{e.source}</span>
                <span
                  className={`col-span-2 text-slate-800 sm:col-span-1 ${e.log ? "font-mono text-xs break-all whitespace-pre-wrap" : ""}`}
                >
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
          <JobLines />
        </ol>
      )}
    </section>
  );
}
