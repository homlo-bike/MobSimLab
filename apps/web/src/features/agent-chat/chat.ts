import { useCallback, useEffect, useRef, useState } from "react";
import { get, send } from "../../session/api";

/** One message of the person's chat with their agents in a project, as the API gives it. */
export interface AgentChatMessage {
  id: string;
  author: "person" | "agent";
  /** The agent session that wrote it, for an agent's message. */
  agentName: string | null;
  body: string;
  at: string;
}

/** Purpose: the API of the person's chat with their agents in a project. Every write sends the CSRF token. */
export function agentChatApi(projectId: string, csrf: string) {
  const base = `/api/projects/${encodeURIComponent(projectId)}/agent-chat`;
  return {
    list: (after: string | null) =>
      get<{ messages: AgentChatMessage[] }>(after ? `${base}?after=${encodeURIComponent(after)}` : base),
    post: (text: string) => send<{ message: AgentChatMessage }>("POST", base, csrf, { text }),
  };
}
export type AgentChatApi = ReturnType<typeof agentChatApi>;

/** How often the chat is asked for new messages while the Agents tab is open, and while it is not, ms. */
export const CHAT_POLL_MS = { open: 4000, closed: 20_000 };

/** What the console's Agents tab knows of the chat. */
export interface AgentChat {
  messages: AgentChatMessage[];
  /** Agent messages since the person last looked at the tab. */
  unseen: number;
  send: (text: string) => Promise<void>;
  /** The tab is open (asks more often) and what is in it is seen. */
  setOpen: (open: boolean) => void;
}

const seenKey = (projectId: string) => `msl.agentChat.seen.${projectId}`;

/**
 * Purpose: follow the person's chat with their agents in a project for the console's Agents tab: the messages, a
 * count of agent messages not seen yet, and sending. Null when there is no chat (no API, or the person may not
 * use agents: the server says no and the tab is not shown).
 */
export function useAgentChat(api: AgentChatApi | null, projectId: string): AgentChat | null {
  const [messages, setMessages] = useState<AgentChatMessage[]>([]);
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
    async (text: string) => {
      if (!api) return;
      const r = await api.post(text);
      setMessages((m) => (m.some((x) => x.id === r.message.id) ? m : [...m, r.message]));
    },
    [api],
  );
  if (!api || !available) return null;
  return {
    messages,
    unseen: messages.filter((m) => m.author === "agent" && Number(m.id) > Number(seen)).length,
    send: sendText,
    setOpen: setOpenState,
  };
}
