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
  /** Who it is directed at: people (user ids) and agent sessions. */
  mentions: { people: string[]; agents: string[] };
  /** It @-mentions the reader. */
  toReader: boolean;
  at: string;
}

/** Who takes part in the shared tab, for @-mentions. */
export interface ChatParticipants {
  people: { id: string; name: string }[];
  agents: { id: string; name: string; personName: string }[];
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
}

/** One of the person's agent sessions in the project: it has its own private tab. */
export interface ChatAgent {
  id: string;
  name: string;
}

/** Purpose: the API of the person's chat with their agents in a project. Every write sends the CSRF token. */
export function agentChatApi(projectId: string, csrf: string) {
  const base = `/api/projects/${encodeURIComponent(projectId)}/agent-chat`;
  return {
    list: (after: string | null) =>
      get<{ messages: AgentChatMessage[] } & ChatInfo>(
        after ? `${base}?after=${encodeURIComponent(after)}` : base,
      ),
    /** `to`: null for the shared chat, an agent session's id for the private chat with it. */
    post: (text: string, to: string | null, mentions?: { people: string[]; agents: string[] }) =>
      send<{ message: AgentChatMessage }>("POST", base, csrf, {
        text,
        to,
        ...(mentions ? { mentions } : {}),
      }),
    /** Open the shared tab to every member and their agents, or close it (Owners). */
    setShared: (shared: boolean) => send<{ shared: boolean }>("PUT", `${base}/shared`, csrf, { shared }),
  };
}
export type AgentChatApi = ReturnType<typeof agentChatApi>;

/** How often the chat is asked for new messages while the Agents tab is open, and while it is not, ms. */
export const CHAT_POLL_MS = { open: 4000, closed: 20_000 };

/** What the console's Agents tab knows of the chat. */
export interface AgentChat extends ChatInfo {
  messages: AgentChatMessage[];
  /** Messages of others since the person last looked at the tab. */
  unseen: number;
  /** Write to the shared tab (`to` null, with its @-mentions) or privately to one agent session. */
  send: (text: string, to: string | null, mentions?: { people: string[]; agents: string[] }) => Promise<void>;
  /** Open the shared tab to everyone, or close it (Owners); the chat is read again. */
  setShared: (shared: boolean) => Promise<void>;
  /** The tab is open (asks more often) and what is in it is seen. */
  setOpen: (open: boolean) => void;
}

const NO_INFO: ChatInfo = {
  agents: [],
  participants: { people: [], agents: [] },
  shared: false,
  canShare: false,
  canWriteShared: true,
  canUseAgents: true,
};

const seenKey = (projectId: string) => `msl.agentChat.seen.${projectId}`;

/**
 * Purpose: follow the person's chat with their agents in a project for the console's Agents tab: the messages, a
 * count of agent messages not seen yet, and sending. Null when there is no chat (no API, or the person may not
 * use agents: the server says no and the tab is not shown).
 */
export function useAgentChat(api: AgentChatApi | null, projectId: string): AgentChat | null {
  const [messages, setMessages] = useState<AgentChatMessage[]>([]);
  const [info, setInfo] = useState<ChatInfo>(NO_INFO);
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
  const fetchNew = useCallback(async () => {
    if (!api) return;
    try {
      const r = await api.list(last.current);
      setAvailable(true);
      setInfo({
        agents: r.agents ?? [],
        participants: r.participants ?? NO_INFO.participants,
        shared: !!r.shared,
        canShare: !!r.canShare,
        canWriteShared: r.canWriteShared !== false,
        canUseAgents: r.canUseAgents !== false,
      });
      if (r.messages.length) {
        last.current = r.messages.at(-1)!.id;
        setMessages((m) => [...m, ...r.messages.filter((x) => !m.some((y) => y.id === x.id))].slice(-500));
      }
    } catch {
      // No chat for this person (403), or the server is away for a moment: try again later.
    }
  }, [api]);
  useEffect(() => {
    last.current = null;
    setMessages([]);
    setAvailable(false);
  }, [api]);
  useEffect(() => {
    if (!api) return;
    void fetchNew();
    const timer = window.setInterval(() => void fetchNew(), open ? CHAT_POLL_MS.open : CHAT_POLL_MS.closed);
    return () => window.clearInterval(timer);
  }, [api, open, fetchNew]);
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
  const sendText = useCallback(
    async (text: string, to: string | null, mentions?: { people: string[]; agents: string[] }) => {
      if (!api) return;
      const r = await api.post(text, to, mentions);
      setMessages((m) => (m.some((x) => x.id === r.message.id) ? m : [...m, r.message]));
    },
    [api],
  );
  const setShared = useCallback(
    async (shared: boolean) => {
      if (!api) return;
      await api.setShared(shared);
      // Who is in the shared tab changed: read it from the start.
      last.current = null;
      setMessages([]);
      await fetchNew();
    },
    [api, fetchNew],
  );
  if (!api || !available) return null;
  return {
    ...info,
    messages,
    unseen: messages.filter((m) => !(m.author === "person" && m.mine) && Number(m.id) > Number(seen)).length,
    send: sendText,
    setShared,
    setOpen: setOpenState,
  };
}
