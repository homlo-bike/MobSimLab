import { type FormEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../i18n/i18n";
import { engineErrorText } from "../../i18n/engine";
import { PenIcon, TrashIcon } from "../../shell/icons";
import type { AgentChat, AgentChatMessage, ChatMentions, ChatParticipants, ChatSummary } from "./chat";

/** What the filter shows. */
type Filter = "all" | "people" | "agents" | "toMe" | "mine";
const FILTERS: Filter[] = ["all", "people", "agents", "toMe", "mine"];

/** One name that can be @-mentioned: a person, an agent session, or a group or team (id `all`, `team:tram`). */
interface Mentionable {
  kind: "person" | "agent" | "group";
  id: string;
  name: string;
  /** For an agent: whose it is. */
  of?: string;
}

/** The groups every shared tab has: everyone, every person, every agent session. */
const GROUPS = ["all", "users", "agents"] as const;

/**
 * Purpose: everyone in the shared tab who can be @-mentioned: the people and the agent sessions, and with `groups`
 * (the agents chat, not comments) also @all, @users, @agents and each team of the sessions (@tram mentions the
 * sessions with that team).
 */
export function mentionables(p: ChatParticipants, groups = false): Mentionable[] {
  const teams = groups ? [...new Set(p.agents.flatMap((x) => x.teams ?? []))].sort() : [];
  return [
    ...(groups ? GROUPS.map((g) => ({ kind: "group" as const, id: g, name: g })) : []),
    ...teams.map((x) => ({ kind: "group" as const, id: `team:${x}`, name: x })),
    ...p.people.filter((x) => x.name).map((x) => ({ kind: "person" as const, id: x.id, name: x.name })),
    ...p.agents.map((x) => ({ kind: "agent" as const, id: x.id, name: x.name, of: x.personName })),
  ];
}

/** Purpose: whether a text holds "@name" as a whole word (so "@all" is not found in "@allison"). */
function holdsWord(lower: string, name: string): boolean {
  const at = `@${name}`;
  for (let i = lower.indexOf(at); i >= 0; i = lower.indexOf(at, i + 1))
    if (!/[\p{L}\p{N}_-]/u.test(lower.charAt(i + at.length))) return true;
  return false;
}

/** Purpose: who a text @-mentions: each participant whose "@name" it holds, and each group or team as a word. */
export function mentionsIn(text: string, all: readonly Mentionable[]): ChatMentions {
  const lower = text.toLocaleLowerCase();
  const hit = all.filter((m) =>
    m.kind === "group"
      ? holdsWord(lower, m.name.toLocaleLowerCase())
      : lower.includes(`@${m.name.toLocaleLowerCase()}`),
  );
  const groups = [...new Set(hit.filter((m) => m.kind === "group").map((m) => m.id))];
  return {
    people: [...new Set(hit.filter((m) => m.kind === "person").map((m) => m.id))],
    agents: [...new Set(hit.filter((m) => m.kind === "agent").map((m) => m.id))],
    ...(groups.length ? { groups } : {}),
  };
}

/** Purpose: whether a message passes the filter and the search. */
function shows(m: AgentChatMessage, filter: Filter, query: string): boolean {
  if (filter === "people" && m.author !== "person") return false;
  if (filter === "agents" && m.author !== "agent") return false;
  if (filter === "toMe" && !m.toReader) return false;
  if (filter === "mine" && !m.mine) return false;
  if (!query) return true;
  const q = query.toLocaleLowerCase();
  return [m.body, m.agentName ?? "", m.personName].some((s) => s.toLocaleLowerCase().includes(q));
}

/**
 * A running summary pinned above a tab's messages: the shared tab's, a short text standing for its older messages,
 * which agents read instead of them; or, in an agent's private tab, that agent's own summary of what was meant for
 * it. Agents write them with set_chat_summary. Who may write in the shared tab edits its summary; the person edits
 * their agents' own.
 */
function SummaryCard({
  chat,
  summary,
  when,
  agent,
}: {
  chat: AgentChat;
  summary: ChatSummary;
  when: string;
  agent?: { id: string; name: string };
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const title = agent ? t("agentChat.summary.ownTitle", { name: agent.name }) : t("agentChat.summary.title");
  const save = async () => {
    if (draft === null || !draft.trim()) return;
    setError(null);
    try {
      await chat.setSummary(draft.trim(), agent?.id);
      setDraft(null);
    } catch (x) {
      setError(engineErrorText(x));
    }
  };
  return (
    <details
      data-testid="agent-chat-summary"
      className="shrink-0 border-b border-slate-200 bg-violet-50 px-3 py-1 text-[13px]"
    >
      <summary className="cursor-pointer font-medium">
        {title}{" "}
        <span className="font-normal text-slate-600">
          {t("agentChat.summary.meta", { by: summary.by, time: when, count: summary.newerMessages })}
        </span>
      </summary>
      {draft === null ? (
        <>
          <p className="m-0 max-h-48 overflow-y-auto whitespace-pre-wrap">{summary.text}</p>
          {(agent || chat.canWriteShared) && (
            <button
              type="button"
              className="rounded p-0.5 text-slate-500 hover:text-violet-800"
              aria-label={t("agentChat.summary.edit")}
              title={t("agentChat.summary.edit")}
              onClick={() => setDraft(summary.text)}
            >
              <PenIcon size={14} />
            </button>
          )}
        </>
      ) : (
        <div className="space-y-1">
          <textarea
            className="w-full rounded border border-slate-300 p-1"
            rows={6}
            maxLength={8000}
            aria-label={title}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="flex gap-2">
            <button type="button" className="btn btn-pri" onClick={() => void save()}>
              {t("agentChat.saveEdit")}
            </button>
            <button type="button" className="btn" onClick={() => setDraft(null)}>
              {t("agentChat.cancelEdit")}
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="m-0 text-red-800">
          {error}
        </p>
      )}
    </details>
  );
}

/**
 * The console's Agents tab: the project's agents chat, oldest first, with a filter, a search and a box to write.
 * An All tab holds the shared chat: the person's own chat with all their agents in the project, or, when the
 * project's Owners open it, one chat for every member and all their agents, where people and agents @-mention each
 * other. Each of the person's agent sessions also has a private tab that only it reads. Agents read with
 * read_chat_messages and write with send_chat_message.
 */
export function AgentChatPanel({ chat }: { chat: AgentChat }) {
  const { t, language } = useI18n();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  // null: the All tab; else the agent session of a private tab.
  const [channel, setChannel] = useState<string | null>(null);
  // The message being edited, and its new text.
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // A tab per agent session in the project, and per older private chat still in the list (a session since removed).
  const tabs = useMemo(() => {
    const out = chat.agents.map((a) => ({ id: a.id, name: a.name }));
    for (const m of chat.messages)
      if (m.channel && !out.some((x) => x.id === m.channel))
        out.push({ id: m.channel, name: m.agentName ?? t("agentChat.formerAgent") });
    return out;
  }, [chat.agents, chat.messages, t]);
  const people = useMemo(() => mentionables(chat.participants, true), [chat.participants]);
  const inTab = chat.messages.filter((m) => m.channel === channel);
  const shown = inTab.filter((m) => shows(m, filter, query.trim()));
  const newest = shown.at(-1)?.id;
  const act = async (f: () => Promise<void>) => {
    setError(null);
    try {
      await f();
    } catch (x) {
      setError(engineErrorText(x));
    }
  };
  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [newest]);
  const current = tabs.find((x) => x.id === channel);
  const canWrite = current ? true : chat.canWriteShared;
  // The name being typed after "@", for suggestions (All tab only).
  const typing = current ? null : (/(?:^|\s)@([^@\n]{0,40})$/.exec(text)?.[1] ?? null);
  const suggestions =
    typing === null
      ? []
      : people.filter((m) => m.name.toLocaleLowerCase().startsWith(typing.toLocaleLowerCase())).slice(0, 8);
  const pick = (m: Mentionable) => {
    setText((v) => `${v.slice(0, v.length - (typing?.length ?? 0))}${m.name} `);
    input.current?.focus();
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body || busy || !canWrite) return;
    setBusy(true);
    setError(null);
    try {
      const mentions = current ? undefined : mentionsIn(body, people);
      await chat.send(
        body,
        channel,
        mentions && (mentions.people.length || mentions.agents.length || mentions.groups?.length)
          ? mentions
          : undefined,
      );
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
      second: "2-digit",
      numberingSystem: "latn",
    });
  const who = (m: AgentChatMessage) =>
    m.author === "agent"
      ? m.mine || !chat.shared
        ? (m.agentName ?? "")
        : t("agentChat.agentOf", { agent: m.agentName ?? "", person: m.personName })
      : m.mine
        ? t("agentChat.you")
        : m.personName;
  const tabClass = (on: boolean) =>
    `max-w-[12rem] truncate rounded px-2 py-0.5 text-xs ${on ? "bg-violet-100 font-medium text-violet-900" : "text-slate-600 hover:bg-slate-100"}`;
  const placeholder = current
    ? t("agentChat.placeholderTo", { name: current.name })
    : chat.shared
      ? t("agentChat.placeholderShared")
      : t("agentChat.placeholder");
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-slate-200 px-3 py-1">
        <div role="tablist" aria-label={t("agentChat.tab")} className="flex flex-wrap gap-1">
          <button
            type="button"
            role="tab"
            aria-selected={channel === null}
            className={tabClass(channel === null)}
            onClick={() => setChannel(null)}
            data-testid="agent-chat-all"
          >
            {t("agentChat.all")}
          </button>
          {tabs.map((a) => (
            <button
              key={a.id}
              type="button"
              role="tab"
              aria-selected={channel === a.id}
              className={tabClass(channel === a.id)}
              onClick={() => setChannel(a.id)}
              data-testid="agent-chat-agent"
            >
              {a.name}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        <select
          className="rounded border border-slate-300 bg-white px-1 text-xs"
          aria-label={t("agentChat.filter")}
          value={filter}
          onChange={(e) => setFilter(e.target.value as Filter)}
          data-testid="agent-chat-filter"
        >
          {FILTERS.map((f) => (
            <option key={f} value={f}>
              {t(`agentChat.filter.${f}`)}
            </option>
          ))}
        </select>
        <input
          type="search"
          className="w-40 rounded border border-slate-300 px-1 text-xs"
          aria-label={t("agentChat.search")}
          placeholder={t("agentChat.search")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {!current && chat.summary && (
        <SummaryCard chat={chat} summary={chat.summary} when={time(chat.summary.at)} />
      )}
      {current && chat.agentSummaries[current.id] && (
        <SummaryCard
          chat={chat}
          summary={chat.agentSummaries[current.id]!}
          when={time(chat.agentSummaries[current.id]!.at)}
          agent={current}
        />
      )}
      <ol
        ref={list}
        role="log"
        aria-live="polite"
        aria-label={current ? current.name : t("agentChat.all")}
        data-testid="agent-chat"
        className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0 text-[13px]"
      >
        {chat.hasOlder && (
          <li className="px-3 py-1 text-center">
            <button
              type="button"
              className="text-xs text-violet-800 underline"
              disabled={loadingOlder}
              onClick={() =>
                void act(async () => {
                  setLoadingOlder(true);
                  try {
                    await chat.loadOlder();
                  } finally {
                    setLoadingOlder(false);
                  }
                })
              }
            >
              {t("agentChat.loadOlder")}
            </button>
          </li>
        )}
        {inTab.length === 0 && (
          <li className="px-3 py-2 text-slate-500">
            {current
              ? t("agentChat.emptyPrivate", { name: current.name })
              : chat.shared
                ? t("agentChat.emptyShared")
                : t("agentChat.empty")}
          </li>
        )}
        {inTab.length > 0 && shown.length === 0 && (
          <li className="px-3 py-2 text-slate-500">{t("agentChat.noMatch")}</li>
        )}
        {shown.map((m) => (
          <li
            key={m.id}
            data-to-me={m.toReader ? "true" : undefined}
            className={`grid grid-cols-[auto_1fr] items-baseline gap-x-2 border-b border-slate-100 px-3 py-1 sm:grid-cols-[auto_10rem_1fr] ${m.toReader ? "bg-amber-50" : ""}`}
          >
            <span className="font-mono text-xs whitespace-nowrap text-slate-500 tabular-nums">
              {time(m.at)}
            </span>
            <span
              className={`inline-flex min-w-0 items-center gap-1.5 text-xs font-medium ${m.author === "agent" ? "text-violet-800" : "text-slate-700"}`}
            >
              <span
                aria-hidden="true"
                className={`h-2 w-2 shrink-0 rounded-full ${m.toReader ? "bg-amber-500" : m.author === "agent" ? "bg-violet-500" : "bg-slate-400"}`}
              />
              <span className="truncate">{who(m)}</span>
            </span>
            {m.deleted ? (
              <span className="col-span-2 text-slate-500 italic sm:col-span-1">{t("agentChat.deleted")}</span>
            ) : editing?.id === m.id ? (
              <form
                className="col-span-2 flex items-center gap-1 sm:col-span-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  const text = editing.text.trim();
                  if (!text) return;
                  void act(async () => {
                    await chat.edit(m.id, text);
                    setEditing(null);
                  });
                }}
              >
                <input
                  className="input min-w-0 flex-1"
                  value={editing.text}
                  maxLength={4000}
                  aria-label={t("agentChat.editLabel")}
                  onChange={(e) => setEditing({ id: m.id, text: e.target.value })}
                />
                <button type="submit" className="btn btn-pri" disabled={!editing.text.trim()}>
                  {t("agentChat.saveEdit")}
                </button>
                <button type="button" className="btn" onClick={() => setEditing(null)}>
                  {t("agentChat.cancelEdit")}
                </button>
              </form>
            ) : (
              <span className="group col-span-2 flex items-baseline gap-2 sm:col-span-1">
                <span className="min-w-0 flex-1 break-words whitespace-pre-wrap text-slate-800">
                  {m.body}
                  {m.editedAt && <span className="ml-1 text-xs text-slate-500">{t("agentChat.edited")}</span>}
                </span>
                {m.canEdit && (
                  <button
                    type="button"
                    className="self-center text-slate-400 hover:text-violet-800"
                    aria-label={t("agentChat.edit")}
                    title={t("agentChat.edit")}
                    onClick={() => setEditing({ id: m.id, text: m.body })}
                  >
                    <PenIcon size={14} />
                  </button>
                )}
                {m.canDelete && (
                  <button
                    type="button"
                    className="self-center text-slate-400 hover:text-red-800"
                    aria-label={t("agentChat.delete")}
                    title={t("agentChat.delete")}
                    onClick={() => {
                      if (window.confirm(t("agentChat.deleteConfirm"))) void act(() => chat.remove(m.id));
                    }}
                  >
                    <TrashIcon size={14} />
                  </button>
                )}
              </span>
            )}
          </li>
        ))}
      </ol>
      {suggestions.length > 0 && (
        <ul
          role="listbox"
          aria-label={t("agentChat.mentionList")}
          className="m-0 flex shrink-0 list-none flex-wrap gap-1 border-t border-slate-200 px-3 py-1"
        >
          {suggestions.map((m) => (
            <li key={`${m.kind}-${m.id}`}>
              <button
                type="button"
                role="option"
                aria-selected={false}
                className="rounded bg-slate-100 px-2 py-0.5 text-xs hover:bg-violet-100"
                onClick={() => pick(m)}
              >
                @{m.name}
                {m.kind === "group"
                  ? ` · ${t(m.id.startsWith("team:") ? "agentChat.group.team" : `agentChat.group.${m.id as (typeof GROUPS)[number]}`)}`
                  : m.of
                    ? ` · ${m.of}`
                    : ""}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(e) => void submit(e)}
        className="flex shrink-0 items-center gap-2 border-t border-slate-200 px-3 py-1.5"
      >
        <input
          ref={input}
          className="input min-h-8 min-w-0 flex-1 py-1 text-sm"
          value={text}
          maxLength={4000}
          disabled={!canWrite}
          aria-label={placeholder}
          placeholder={placeholder}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          type="submit"
          className="btn btn-pri min-h-8 px-3 text-sm"
          disabled={busy || !text.trim() || !canWrite}
        >
          {t("agentChat.send")}
        </button>
      </form>
      <p className="shrink-0 px-3 pb-1 text-xs text-slate-500">
        {error ? (
          <span role="alert" className="text-red-800">
            {error}
          </span>
        ) : current ? (
          t("agentChat.privateTo", { name: current.name })
        ) : !canWrite ? (
          t("agentChat.readOnly")
        ) : chat.shared ? (
          t("agentChat.sharedNote")
        ) : (
          t("agentChat.private")
        )}
      </p>
    </div>
  );
}

/**
 * Project preferences: whether the project's agents chat has one shared tab for every member and all their agents
 * (ADR-0035, migration 0036). Off by default; only Owners change it. Private tabs stay private either way.
 */
export function AgentChatSharing({ chat }: { chat: AgentChat }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <section
      aria-labelledby="pp-chat"
      className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 md:p-6"
      data-testid="chat-sharing"
    >
      <h2 id="pp-chat" className="caps m-0">
        {t("agentChat.sharedTitle")}
      </h2>
      <p className="mt-1 text-sm text-slate-600">{t("agentChat.sharedHelp")}</p>
      <label className="mt-3 flex items-center gap-2">
        <input
          type="checkbox"
          checked={chat.shared}
          disabled={!chat.canShare || busy}
          onChange={async (e) => {
            setBusy(true);
            setError(null);
            try {
              await chat.setShared(e.target.checked);
            } catch (x) {
              setError(engineErrorText(x));
            } finally {
              setBusy(false);
            }
          }}
        />
        {t("agentChat.sharedLabel")}
      </label>
      {!chat.canShare && <p className="mt-2 text-sm text-slate-500">{t("agentChat.sharedOwners")}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {(["keeper", "fallback"] as const).map((which) => (
          <label key={which} className="flex items-center gap-2">
            {t(which === "keeper" ? "agentChat.keeper.title" : "agentChat.keeper.fallback")}
            <select
              className="min-h-9 rounded border border-slate-300 bg-white px-2"
              disabled={!chat.canShare || busy}
              value={(which === "keeper" ? chat.summaryKeeper : chat.summaryFallback) ?? ""}
              onChange={async (e) => {
                const v = e.target.value || null;
                setBusy(true);
                setError(null);
                try {
                  await chat.setSummaryKeeper(
                    which === "keeper" ? v : chat.summaryKeeper,
                    which === "fallback" ? v : chat.summaryFallback,
                  );
                } catch (x) {
                  setError(engineErrorText(x));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <option value="">{t("agentChat.keeper.none")}</option>
              {chat.participants.agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {t("agentChat.agentOf", { agent: a.name, person: a.personName })}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-800">
          {error}
        </p>
      )}
    </section>
  );
}
