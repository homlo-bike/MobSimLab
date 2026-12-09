import { type FormEvent, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n/i18n";
import { engineErrorText } from "../../i18n/engine";
import type { AgentChat } from "./chat";

/**
 * The console's Agents tab: the person's chat with their AI agents in this project, oldest first, and a box to
 * write to them. Agents read it with read_chat_messages and write with send_chat_message; nobody else sees it.
 */
export function AgentChatPanel({ chat }: { chat: AgentChat }) {
  const { t, language } = useI18n();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const newest = chat.messages.at(-1)?.id;
  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [newest]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    setError(null);
    try {
      await chat.send(body);
      setText("");
    } catch (x) {
      setError(engineErrorText(x));
    } finally {
      setBusy(false);
    }
  };
  const time = (at: string) =>
    new Date(at).toLocaleTimeString(language, {
      hour: "2-digit",
      minute: "2-digit",
      numberingSystem: "latn",
    });
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ol
        ref={list}
        role="log"
        aria-live="polite"
        aria-label={t("agentChat.tab")}
        data-testid="agent-chat"
        className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0 text-[13px]"
      >
        {chat.messages.length === 0 && <li className="px-3 py-2 text-slate-500">{t("agentChat.empty")}</li>}
        {chat.messages.map((m) => (
          <li
            key={m.id}
            className={`grid grid-cols-[auto_8rem_1fr] items-baseline gap-x-2 border-b border-slate-100 px-3 py-1 ${m.author === "agent" ? "bg-violet-50" : ""}`}
          >
            <span className="font-mono text-xs whitespace-nowrap text-slate-500 tabular-nums">
              {time(m.at)}
            </span>
            <span
              className={`truncate text-xs font-medium ${m.author === "agent" ? "text-violet-800" : "text-slate-700"}`}
            >
              {m.author === "agent" ? m.agentName : t("agentChat.you")}
            </span>
            <span className="break-words whitespace-pre-wrap text-slate-800">{m.body}</span>
          </li>
        ))}
      </ol>
      <form
        onSubmit={(e) => void submit(e)}
        className="flex shrink-0 items-center gap-2 border-t border-slate-200 px-3 py-1.5"
      >
        <input
          className="input min-w-0 flex-1"
          value={text}
          maxLength={4000}
          aria-label={t("agentChat.placeholder")}
          placeholder={t("agentChat.placeholder")}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="btn btn-pri" disabled={busy || !text.trim()}>
          {t("agentChat.send")}
        </button>
      </form>
      <p className="shrink-0 px-3 pb-1 text-xs text-slate-500">
        {error ? (
          <span role="alert" className="text-red-800">
            {error}
          </span>
        ) : (
          t("agentChat.private")
        )}
      </p>
    </div>
  );
}
