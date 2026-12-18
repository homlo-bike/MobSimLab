import { useCallback, useEffect, useRef, useState } from "react";
import { get, send } from "../../session/api";

/** One message of the person's chat with their agents in a project, as the API gives it. */
export interface AgentChatMessage {
  id: string;
  author: "person" | "agent";
  /** The agent session that wrote it, for an agent's message. */
  agentName: string | null;
  /** The person who wrote it, or whose agent wrote it. */
  personName: string;
  /** The reader wrote it, or one of the reader's agents did. */
  mine: boolean;
  /** Null: the shared tab; else the agent session of the reader's private chat with it. */
  channel: string | null;
  body: string;
  /** Who it is directed at: people (user ids), agent sessions, and groups (`all`, `users`, `agents`, `team:<name>`). */
  mentions: ChatMentions;
  /** It @-mentions the reader. */
  toReader: boolean;
  at: string;
  /** When its writer last edited it. */
  editedAt: string | null;
  /** It was deleted; its text is gone. */
  deleted: boolean;
  /** The reader wrote it and may edit it. */
  canEdit: boolean;
  /** The reader may delete it (their own, or as an Owner any in a project-wide chat). */
  canDelete: boolean;
}

/** Who a message @-mentions: people (user ids), agent sessions, and groups and teams. */
export interface ChatMentions {
  people: string[];
  agents: string[];
  /** `all` (everyone), `users` (every person), `agents` (every agent session) or `team:<name>`. */
  groups?: string[];
}

/** Who takes part in the shared tab, for @-mentions; `teams`: the team names a session's person gave it. */
export interface ChatParticipants {
  people: { id: string; name: string }[];
  agents: { id: string; name: string; personName: string; teams?: string[] }[];
}

/** What the API says of the chat besides its messages. */
export interface ChatInfo {
  /** The person's agent sessions in the project, one private tab each. */
  agents: ChatAgent[];
  participants: ChatParticipants;
  /** The shared tab is open to every member and their agents. */
  shared: boolean;
  /** The person may open or close it (an Owner). */
  canShare: boolean;
  canWriteShared: boolean;
  /** The person's role includes AI agents: private tabs. */
  canUseAgents: boolean;
  /** The shared tab's running summary, which agents read instead of the older messages; null: none yet. */
  summary: ChatSummary | null;
  /** The own summary of each of the person's agent sessions (what was meant for it), by session id. */
  agentSummaries: Record<string, ChatSummary>;
  /** The agent sessions the Owners chose to keep the shared summary, and the one keeping it now (null: none). */
  summaryKeeper: string | null;
  summaryFallback: string | null;
  summaryKeptBy: string | null;
  /** Days the project keeps chat messages, or null: for good. Owners (canShare) change it. */
  keepDays: number | null;
  /** When a chat history of the project was last deleted; a change reads the chat again from the start. */
  clearedAt: string | null;
  /** The person may delete their own chat history (private tabs, and the All tab while it is their own). */
  canClearOwn: boolean;
  /** The person may delete the All tab the project opened to everyone (an Owner). */
  canClearShared: boolean;
}

/** How long a project may keep its chat's messages, days; null keeps them for good. */
export const CHAT_KEEP_DAYS = [30, 90, 180, 365] as const;

/** The running summary of the shared tab: a short text standing for the messages up to `throughId`. */
export interface ChatSummary {
  text: string;
  throughId: string;
  /** The agent session or person who last wrote it. */
  by: string;
  byAgent: boolean;
  at: string;
  /** Messages of the shared tab after it. */
  newerMessages: number;
}

/** One of the person's agent sessions in the project: it has its own private tab. */
export interface ChatAgent {
  id: string;
  name: string;
}

/** One read of the chat: messages, whether older ones remain, the messages changed since, and the server time. */
export interface ChatRead extends ChatInfo {
  messages: AgentChatMessage[];
  hasOlder: boolean;
  changes: AgentChatMessage[];
  now: string;
}

/** Purpose: the API of the person's chat with their agents in a project. Every write sends the CSRF token. */
export function agentChatApi(projectId: string, csrf: string) {
  const base = `/api/projects/${encodeURIComponent(projectId)}/agent-chat`;
  const query = (q: Record<string, string | null | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
    const t = p.toString();
    return t ? `${base}?${t}` : base;
  };
  return {
    /** The newest messages, those after an id (with changes since a time), or those before an id. */
    list: (after: string | null, since?: string | null, before?: string | null) =>
      get<ChatRead>(query({ after, since: after ? since : null, before })),
    /** `to`: null for the shared chat, an agent session's id for the private chat with it. */
    post: (text: string, to: string | null, mentions?: ChatMentions) =>
      send<{ message: AgentChatMessage }>("POST", base, csrf, {
        text,
        to,
        ...(mentions ? { mentions } : {}),
      }),
    edit: (id: string, text: string) =>
      send<{ message: AgentChatMessage }>("PATCH", `${base}/${encodeURIComponent(id)}`, csrf, { text }),
    remove: (id: string) => send<void>("DELETE", `${base}/${encodeURIComponent(id)}`, csrf),
    /** Open the shared tab to every member and their agents, or close it (Owners). */
    setShared: (shared: boolean) => send<{ shared: boolean }>("PUT", `${base}/shared`, csrf, { shared }),
    /** Write or edit the shared tab's running summary. */
    /** Choose the agent sessions that keep the shared summary (Owners). */
    setSummaryKeeper: (keeper: string | null, fallback: string | null) =>
      send<{ summaryKeeper: string | null }>("PUT", `${base}/summary-keeper`, csrf, { keeper, fallback }),
    /** How long the project keeps its chat's messages (Owners); null: for good. */
    setKeep: (days: number | null) =>
      send<{ keepDays: number | null }>("PUT", `${base}/keep`, csrf, { days }),
    /** Delete the person's own chat history, or (Owners) the All tab open to everyone. */
    clear: (chat: "own" | "shared") => send<{ deleted: number }>("POST", `${base}/clear`, csrf, { chat }),
    setSummary: (text: string, agent?: string) =>
      send<{ summary: ChatSummary }>("PUT", `${base}/summary`, csrf, { text, ...(agent ? { agent } : {}) }),
  };
}
export type AgentChatApi = ReturnType<typeof agentChatApi>;

/**
 * How often the chat is read while the Agents tab is open and while it is not, ms. With the live connection up,
 * a ping reads it at once and these only catch a missed ping.
 */
export const CHAT_POLL_MS = { open: 4000, closed: 20_000, live: 60_000 };

/** What the console's Agents tab knows of the chat. */
export interface AgentChat extends ChatInfo {
  messages: AgentChatMessage[];
  /** Messages of others since the person last looked at the tab. */
  unseen: number;
  /** Of those, the ones that @-mention the person. */
  unseenMentions: number;
  /** Older messages remain to load. */
  hasOlder: boolean;
  loadOlder: () => Promise<void>;
  /** Write to the shared tab (`to` null, with its @-mentions) or privately to one agent session. */
  send: (text: string, to: string | null, mentions?: ChatMentions) => Promise<void>;
  edit: (id: string, text: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** Open the shared tab to everyone, or close it (Owners); the chat is read again. */
  setShared: (shared: boolean) => Promise<void>;
  /** Write or edit the shared tab's running summary, or with `agent` that agent session's own. */
  setSummary: (text: string, agent?: string) => Promise<void>;
  /** Choose the agent sessions that keep the shared summary (Owners); the chat is read again. */
  setSummaryKeeper: (keeper: string | null, fallback: string | null) => Promise<void>;
  /** How long the project keeps its chat's messages (Owners); the chat is read again. */
  setKeepDays: (days: number | null) => Promise<void>;
  /** Delete the person's own chat history, or (Owners) the All tab open to everyone; the chat is read again. */
  clear: (chat: "own" | "shared") => Promise<void>;
  /** The tab is open (asks more often) and what is in it is seen. */
  setOpen: (open: boolean) => void;
}

/** The live connection of the project: a counter that grows with each chat ping, and whether it is up. */
export interface ChatLive {
  ping: number;
  connected: boolean;
}

const NO_INFO: ChatInfo = {
  agents: [],
  participants: { people: [], agents: [] },
  shared: false,
  canShare: false,
  canWriteShared: true,
  canUseAgents: true,
  summary: null,
  agentSummaries: {},
  summaryKeeper: null,
  summaryFallback: null,
  summaryKeptBy: null,
  keepDays: null,
  clearedAt: null,
  canClearOwn: false,
  canClearShared: false,
};

const seenKey = (projectId: string) => `msl.agentChat.seen.${projectId}`;

/** Purpose: messages merged by id (a newer copy replaces an older one), oldest first, at most `max`. */
function merge(
  a: readonly AgentChatMessage[],
  b: readonly AgentChatMessage[],
  max = 2000,
): AgentChatMessage[] {
  const by = new Map(a.map((m) => [m.id, m]));
  for (const m of b) by.set(m.id, m);
  return [...by.values()].sort((x, y) => Number(x.id) - Number(y.id)).slice(-max);
}

/**
 * Purpose: follow the project's agents chat for the console's Agents tab: the messages (new ones at once when the
 * live connection pings, edits and deletions too), older ones on request, counts of new messages and mentions,
 * and writing, editing and deleting. Null when there is no chat (no API, or the server says no).
 */
export function useAgentChat(
  api: AgentChatApi | null,
  projectId: string,
  live: ChatLive = { ping: 0, connected: false },
): AgentChat | null {
  const [messages, setMessages] = useState<AgentChatMessage[]>([]);
  const [info, setInfo] = useState<ChatInfo>(NO_INFO);
  const [hasOlder, setHasOlder] = useState(false);
  const [available, setAvailable] = useState(false);
  const [open, setOpenState] = useState(false);
  const [seen, setSeen] = useState<string>(() => {
    try {
      return localStorage.getItem(seenKey(projectId)) ?? "0";
    } catch {
      return "0";
    }
  });
  const last = useRef<string | null>(null);
  const since = useRef<string | null>(null);
  const first = useRef<string | null>(null);
  /** The clearedAt of the last read, undefined before the first: a change means a history was deleted. */
  const cleared = useRef<string | null | undefined>(undefined);
  const fetchNew = useCallback(async () => {
    if (!api) return;
    try {
      let r = await api.list(last.current, since.current);
      const clearedAt = r.clearedAt ?? null;
      if (cleared.current !== undefined && cleared.current !== clearedAt && last.current !== null) {
        // A chat history was deleted since: what this window holds may be gone, so read it from the start.
        last.current = null;
        since.current = null;
        first.current = null;
        setMessages([]);
        r = await api.list(null, null);
      }
      cleared.current = clearedAt;
      setAvailable(true);
      setInfo({
        agents: r.agents ?? [],
        participants: r.participants ?? NO_INFO.participants,
        shared: !!r.shared,
        canShare: !!r.canShare,
        canWriteShared: r.canWriteShared !== false,
        canUseAgents: r.canUseAgents !== false,
        summary: r.summary ?? null,
        agentSummaries: r.agentSummaries ?? {},
        summaryKeeper: r.summaryKeeper ?? null,
        summaryFallback: r.summaryFallback ?? null,
        summaryKeptBy: r.summaryKeptBy ?? null,
        keepDays: r.keepDays ?? null,
        clearedAt,
        canClearOwn: !!r.canClearOwn,
        canClearShared: !!r.canClearShared,
      });
      since.current = r.now ?? null;
      if (last.current === null) {
        setHasOlder(!!r.hasOlder);
        first.current = r.messages[0]?.id ?? null;
      }
      if (r.messages.length) last.current = r.messages.at(-1)!.id;
      // Messages past the project's time limit are deleted on the server within the hour; drop them here too.
      const from = r.keepDays ? Date.now() - r.keepDays * 86_400_000 : null;
      setMessages((m) => {
        const fresh = from === null ? m : m.filter((x) => Date.parse(x.at) >= from);
        // The same array when nothing expired, so a quiet read does not draw the chat again.
        const kept = fresh.length === m.length ? m : fresh;
        return r.messages.length || r.changes?.length
          ? merge(merge(kept, r.changes ?? []), r.messages)
          : kept;
      });
    } catch {
      // No chat for this person (403), or the server is away for a moment: try again later.
    }
  }, [api]);
  const restart = useCallback(() => {
    cleared.current = undefined;
    last.current = null;
    since.current = null;
    first.current = null;
    setMessages([]);
    setHasOlder(false);
  }, []);
  useEffect(() => {
    restart();
    setAvailable(false);
  }, [api, restart]);
  useEffect(() => {
    if (!api) return;
    void fetchNew();
    const every = live.connected ? CHAT_POLL_MS.live : open ? CHAT_POLL_MS.open : CHAT_POLL_MS.closed;
    const timer = window.setInterval(() => void fetchNew(), every);
    return () => window.clearInterval(timer);
  }, [api, open, fetchNew, live.connected, live.ping]);
  const newest = messages.at(-1)?.id ?? "0";
  useEffect(() => {
    if (!open || newest === "0" || Number(newest) <= Number(seen)) return;
    setSeen(newest);
    try {
      localStorage.setItem(seenKey(projectId), newest);
    } catch {
      // Storage blocked: the count starts again next time.
    }
  }, [open, newest, seen, projectId]);
  const loadOlder = useCallback(async () => {
    if (!api || !first.current) return;
    const r = await api.list(null, null, first.current);
    setHasOlder(!!r.hasOlder);
    if (r.messages.length) {
      first.current = r.messages[0]!.id;
      setMessages((m) => merge(r.messages, m, 10_000));
    }
  }, [api]);
  const sendText = useCallback(
    async (text: string, to: string | null, mentions?: ChatMentions) => {
      if (!api) return;
      const r = await api.post(text, to, mentions);
      setMessages((m) => merge(m, [r.message]));
    },
    [api],
  );
  const edit = useCallback(
    async (id: string, text: string) => {
      if (!api) return;
      const r = await api.edit(id, text);
      setMessages((m) => merge(m, [r.message]));
    },
    [api],
  );
  const remove = useCallback(
    async (id: string) => {
      if (!api) return;
      await api.remove(id);
      setMessages((m) =>
        m.map((x) => (x.id === id ? { ...x, body: "", deleted: true, canEdit: false, canDelete: false } : x)),
      );
    },
    [api],
  );
  const setSummary = useCallback(
    async (text: string, agent?: string) => {
      if (!api) return;
      const r = await api.setSummary(text, agent);
      setInfo((i) =>
        agent
          ? { ...i, agentSummaries: { ...i.agentSummaries, [agent]: r.summary } }
          : { ...i, summary: r.summary },
      );
    },
    [api],
  );
  const setSummaryKeeper = useCallback(
    async (keeper: string | null, fallback: string | null) => {
      if (!api) return;
      await api.setSummaryKeeper(keeper, fallback);
      await fetchNew();
    },
    [api, fetchNew],
  );
  const setShared = useCallback(
    async (shared: boolean) => {
      if (!api) return;
      await api.setShared(shared);
      // Who is in the shared tab changed: read it from the start.
      restart();
      await fetchNew();
    },
    [api, fetchNew, restart],
  );
  const setKeepDays = useCallback(
    async (days: number | null) => {
      if (!api) return;
      await api.setKeep(days);
      // Older messages may be gone: read the chat from the start.
      restart();
      await fetchNew();
    },
    [api, fetchNew, restart],
  );
  const clear = useCallback(
    async (chat: "own" | "shared") => {
      if (!api) return;
      await api.clear(chat);
      restart();
      await fetchNew();
    },
    [api, fetchNew, restart],
  );
  if (!api || !available) return null;
  const fresh = messages.filter(
    (m) => !m.deleted && !(m.author === "person" && m.mine) && Number(m.id) > Number(seen),
  );
  return {
    ...info,
    messages,
    unseen: fresh.length,
    unseenMentions: fresh.filter((m) => m.toReader).length,
    hasOlder,
    loadOlder,
    send: sendText,
    edit,
    remove,
    setShared,
    setSummary,
    setSummaryKeeper,
    setKeepDays,
    clear,
    setOpen: setOpenState,
  };
}
