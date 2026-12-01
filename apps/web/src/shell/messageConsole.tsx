import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { tNow, useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";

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
}

/** The console keeps this many lines; older ones drop off. */
const KEEP = 300;
/** How often the console asks the server what connected agents did. */
const AGENT_POLL_MS = 20_000;

interface Store {
  /** The console is switched on in App settings: the tools send their messages here instead of over the map. */
  on: boolean;
  kinds: ReadonlySet<ConsoleKind>;
  entries: readonly ConsoleEntry[];
  post: (kind: ConsoleKind, source: string, text: string) => void;
  clear: () => void;
}

const ConsoleContext = createContext<Store | null>(null);

const OFF: Pick<Store, "on" | "post"> = { on: false, post: () => {} };

/**
 * Purpose: keep the messages of the map tools and connected agents for the message console (App settings), so
 * they stay readable after they change instead of floating over the map. The history lasts while the page is
 * open, across projects and tabs.
 * Inputs: whether the console is on, the kinds it shows (all when absent), and whether to follow what the
 * person's AI agents do (they may use agents and the console shows that kind).
 */
export function MessageConsoleProvider({
  on,
  kinds,
  agents,
  children,
}: {
  on: boolean;
  kinds: readonly ConsoleKind[] | undefined;
  agents: boolean;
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
  const clear = useCallback(() => setEntries([]), []);
  const kindsKey = (kinds ?? CONSOLE_KINDS).join();
  const shown = useMemo(
    () => new Set(CONSOLE_KINDS.filter((k) => kindsKey.split(",").includes(k))),
    [kindsKey],
  );
  const store = useMemo(
    () => ({ on, kinds: shown, entries, post: on ? post : OFF.post, clear }),
    [on, shown, entries, post, clear],
  );
  return (
    <ConsoleContext.Provider value={store}>
      {on && agents && shown.has("agent") && <AgentActivity post={post} />}
      {children}
    </ConsoleContext.Provider>
  );
}

/**
 * Purpose: the console for the map tools: `on` (send messages to the console, not over the map) and `post`.
 * Outside a MessageConsoleProvider the console is off.
 */
export function useMessageConsole(): Pick<Store, "on" | "post"> {
  return useContext(ConsoleContext) ?? OFF;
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
 * Renders nothing while the console is off.
 */
export function MessageConsole() {
  const { t, language } = useI18n();
  const store = useContext(ConsoleContext);
  const [open, setOpen] = useState(storedOpen);
  const list = useRef<HTMLOListElement>(null);
  const shown = useMemo(() => (store ? store.entries.filter((e) => store.kinds.has(e.kind)) : []), [store]);
  const newest = shown[shown.length - 1];
  // Keep the newest line in view, as a console does.
  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [newest?.id, newest?.times, open]);
  if (!store?.on) return null;
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem(OPEN_KEY, open ? "0" : "1");
    } catch {
      // Storage blocked: the console opens again next time.
    }
  };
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
        <h2 className="m-0 text-sm font-semibold">{t("console.title")}</h2>
        <span className="rounded-full bg-slate-200 px-2 text-xs text-slate-700 tabular-nums">
          {shown.length}
        </span>
        <span className="flex-1" />
        {open && (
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
      {open && (
        <ol
          ref={list}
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
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
