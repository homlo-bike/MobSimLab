import { describe, expect, it, vi } from "vitest";
import { chatPoll, registerLiveTools } from "../src/agents/live.tools";
import type { ChatMessage, ChatReader } from "../src/agents/chat.service";

const P = "11111111-1111-4111-8111-111111111111";
const BUS = "22222222-2222-4222-8222-222222222222";

/** Purpose: the chat tools over a chat kept in memory, as the agent session c1; `handlers` by tool name. */
function setup() {
  const messages: (ChatMessage & { by: string })[] = [];
  let next = 1;
  const add = (
    author: ChatMessage["author"],
    body: string,
    o: { agentName?: string; channel?: string; by?: string; toAgents?: string[] } = {},
  ) => {
    const m = {
      id: String(next++),
      author,
      agentName: o.agentName ?? null,
      personName: o.by === "u2" ? "Bea" : "Ali",
      mine: (o.by ?? "u1") === "u1",
      by: o.by ?? "u1",
      channel: o.channel ?? null,
      body,
      mentions: { people: [], agents: o.toAgents ?? [] },
      toReader: false,
      at: new Date(0).toISOString(),
      editedAt: null as string | null,
      deleted: false,
      canEdit: author === "agent",
      canDelete: author === "agent",
    };
    messages.push(m);
    return m;
  };
  const visible = (r: ChatReader) =>
    messages
      .filter((m) => !m.channel || (m.mine && m.channel === r.agentConnectionId))
      .map((m) => ({ ...m, toReader: m.mentions.agents.includes(r.agentConnectionId ?? "") }));
  const positions = new Map<string, string>();
  type Sum = { text: string; throughId: string; by: string; byAgent: boolean; at: string };
  // By scope: "shared", or an agent session's id for its own summary.
  const summaries = new Map<string, Sum>();
  const chat = {
    summaryKeeper: vi.fn(async () => "c1"),
    summary: vi.fn(async (_a: unknown, _p: string, _r: ChatReader, of: string | null = null) => {
      const x = summaries.get(of ?? "shared");
      return x
        ? { ...x, newerMessages: messages.filter((m) => Number(m.id) > Number(x.throughId)).length }
        : null;
    }),
    setSummary: vi.fn(
      async (
        _a: unknown,
        _p: string,
        text: string,
        _r: ChatReader,
        by: string,
        through: string | null,
        of: string | null = null,
      ) => {
        const x = { text, throughId: through ?? String(next - 1), by, byAgent: true, at: "" };
        summaries.set(of ?? "shared", x);
        return { ...x, newerMessages: 0 };
      },
    ),
    readPosition: vi.fn(async (_a: unknown, _p: string, c: string) => positions.get(c) ?? null),
    markRead: vi.fn(async (_p: string, c: string, id: string) => {
      if (Number(id) > Number(positions.get(c) ?? 0)) positions.set(c, id);
    }),
    byIds: vi.fn(async (_a: unknown, _p: string, ids: string[], r: ChatReader) =>
      visible(r).filter((m) => ids.includes(m.id)),
    ),
    // As the service: oldest first, the first 200 after `after`, else the newest 200 (before `before`).
    page: vi.fn(
      async (_a: unknown, _p: string, range: { after?: string; before?: string }, r: ChatReader) => {
        const all = visible(r).filter(
          (m) =>
            (!range.after || Number(m.id) > Number(range.after)) &&
            (!range.before || Number(m.id) < Number(range.before)),
        );
        if (range.after)
          return {
            messages: all.slice(0, 200),
            hasOlder: false,
            ...(all.length > 200 ? { hasNewer: true } : {}),
            changes: [],
            now: "",
          };
        return { messages: all.slice(-200), hasOlder: all.length > 200, changes: [], now: "" };
      },
    ),
    edit: vi.fn(async (_a: unknown, _p: string, id: string, body: string) => {
      const m = messages.find((x) => x.id === id)!;
      Object.assign(m, { body, editedAt: new Date(1).toISOString() });
      return m;
    }),
    remove: vi.fn(async (_a: unknown, _p: string, id: string) => {
      Object.assign(
        messages.find((x) => x.id === id)!,
        { body: "", deleted: true },
      );
    }),
    participants: vi.fn(async () => ({ people: [{ id: "u1", name: "Ali" }], agents: [] })),
    post: vi.fn(
      async (
        _a: unknown,
        _p: string,
        body: string,
        _r: ChatReader,
        agentName: string | null,
        channel: string | null = null,
      ) => add("agent", body, { agentName: agentName ?? "agent", ...(channel ? { channel } : {}) }),
    ),
  };
  const handlers = new Map<string, (a: Record<string, unknown>) => Promise<unknown>>();
  registerLiveTools(
    {
      server: {
        registerTool: (n: string, _d: unknown, f: (a: Record<string, unknown>) => Promise<unknown>) =>
          handlers.set(n, f),
      },
      userId: "u1",
      role: "user",
      connectionId: "c1",
      clientName: "Claude",
      requestId: null,
      run: (_s: string, f: unknown) => f,
    } as never,
    { projects: {} as never, chat: chat as never },
  );
  return { handlers, chat, add, positions };
}

type Read = {
  messages: { from: string; text: string; yours: boolean; private?: boolean; to_you?: boolean }[];
  last_id: string;
  participants?: unknown;
  note?: string;
};

describe("the agents chat", () => {
  it("reads the chat after a message, and writes as the session", async () => {
    const { handlers, chat, add } = setup();
    expect([...handlers.keys()].sort()).toEqual([
      "delete_chat_message",
      "edit_chat_message",
      "read_chat_messages",
      "send_chat_message",
      "set_chat_summary",
    ]);
    add("person", "Please check the tram stops");
    const r = (await handlers.get("read_chat_messages")!({ project_id: P, wait_s: 0 })) as Read;
    expect(r.messages).toEqual([
      expect.objectContaining({ from: "your person", yours: true, text: "Please check the tram stops" }),
    ]);
    expect(r.participants).toBeDefined();
    const sent = (await handlers.get("send_chat_message")!({
      project_id: P,
      text: "Done: two are too close",
    })) as { sent: { from: string } };
    expect(sent.sent.from).toBe("Claude");
    expect(chat.post).toHaveBeenCalledWith(
      expect.anything(),
      P,
      "Done: two are too close",
      { agentConnectionId: "c1" },
      "Claude",
      null,
      { people: [], agents: [] },
    );
    const after = (await handlers.get("read_chat_messages")!({
      project_id: P,
      after_id: r.last_id,
      wait_s: 0,
    })) as Read;
    expect(after.messages.map((m) => m.from)).toEqual(["Claude"]);
    expect(after.participants).toBeUndefined();
  });

  it("reads a long chat in pieces", async () => {
    const { handlers, add } = setup();
    for (let i = 1; i <= 7; i++) add("agent", `message ${i}`, { agentName: "Bus" });
    const read = (a: Record<string, unknown>) =>
      handlers.get("read_chat_messages")!({ project_id: P, wait_s: 0, ...a }) as Promise<
        Read & { more_after?: boolean; older_before_id?: string }
      >;
    const newest = await read({ count: 3 });
    expect(newest.messages.map((m) => m.text)).toEqual(["message 5", "message 6", "message 7"]);
    expect(newest.older_before_id).toBeDefined();
    const older = await read({ before_id: newest.older_before_id, count: 3 });
    expect(older.messages.map((m) => m.text)).toEqual(["message 2", "message 3", "message 4"]);
    expect(older.older_before_id).toBeDefined();
    const first = await read({ before_id: older.older_before_id, count: 3 });
    expect(first.messages.map((m) => m.text)).toEqual(["message 1"]);
    expect(first.older_before_id).toBeUndefined();
    const on = await read({ after_id: first.last_id, count: 2 });
    expect(on.messages.map((m) => m.text)).toEqual(["message 2", "message 3"]);
    expect(on.more_after).toBe(true);
    const end = await read({ after_id: "6", count: 5 });
    expect(end.messages.map((m) => m.text)).toEqual(["message 7"]);
    expect(end.more_after).toBeUndefined();
    await expect(read({ after_id: "1", before_id: "3" })).rejects.toThrow("not both");
  });

  it("says more messages remain after a full page read after an id", async () => {
    const { handlers, add } = setup();
    for (let i = 1; i <= 250; i++) add("agent", `message ${i}`, { agentName: "Bus" });
    const read = (a: Record<string, unknown>) =>
      handlers.get("read_chat_messages")!({ project_id: P, wait_s: 0, ...a }) as Promise<
        Read & { more_after?: boolean }
      >;
    const first = await read({ after_id: "10" });
    expect(first.messages).toHaveLength(200);
    expect(first.more_after).toBe(true);
    const rest = await read({ after_id: first.last_id });
    expect(rest.messages.map((m) => m.text)[0]).toBe("message 211");
    expect(rest.more_after).toBeUndefined();
  });

  it("marks other members' messages as theirs, not requests, and flags a mention of this session", async () => {
    const { handlers, add } = setup();
    add("person", "Bus agent, move stop 4", { by: "u2", toAgents: [BUS] });
    add("person", "@Claude check the depot", { by: "u2", toAgents: ["c1"] });
    const r = (await handlers.get("read_chat_messages")!({ project_id: P, wait_s: 0 })) as Read;
    expect(r.messages[0]).toMatchObject({ from: "Bea (another member)", yours: false });
    expect(r.messages[0]!.to_you).toBeUndefined();
    expect(r.messages[1]).toMatchObject({ yours: false, to_you: true });
  });

  it("writes privately to the person on request, and reads its own private chat but no other agent's", async () => {
    const { handlers, chat, add } = setup();
    add("person", "Only for the tram agent", { channel: "c2" });
    add("person", "Only for you", { channel: "c1" });
    const sent = (await handlers.get("send_chat_message")!({
      project_id: P,
      text: "Noted",
      private: true,
    })) as {
      sent: { private?: boolean };
    };
    expect(sent.sent.private).toBe(true);
    expect(chat.post).toHaveBeenLastCalledWith(
      expect.anything(),
      P,
      "Noted",
      expect.anything(),
      "Claude",
      "c1",
      expect.anything(),
    );
    const r = (await handlers.get("read_chat_messages")!({ project_id: P, wait_s: 0 })) as Read;
    expect(r.messages).toEqual([
      expect.objectContaining({ text: "Only for you", private: true }),
      expect.objectContaining({ text: "Noted", private: true }),
    ]);
  });

  it("waits for the person's next message or a mention, and gives up at the time asked", async () => {
    chatPoll.everyMs = 20;
    const { handlers, add } = setup();
    const t0 = Date.now();
    const none = (await handlers.get("read_chat_messages")!({ project_id: P, wait_s: 1 })) as Read;
    expect(Date.now() - t0).toBeGreaterThanOrEqual(900);
    expect(none.note).toContain("No new message");
    const waiting = handlers.get("read_chat_messages")!({ project_id: P, wait_s: 5 });
    setTimeout(() => add("person", "Now look at the depot"), 100);
    const got = (await waiting) as Read;
    expect(got.messages.map((m) => m.text)).toEqual(["Now look at the depot"]);
    // Another member's message alone does not end the wait; one that mentions this session does.
    const waiting2 = handlers.get("read_chat_messages")!({ project_id: P, after_id: "1", wait_s: 5 });
    setTimeout(() => add("person", "chatting", { by: "u2" }), 50);
    setTimeout(() => add("person", "@Claude a question", { by: "u2", toAgents: ["c1"] }), 200);
    const got2 = (await waiting2) as Read;
    expect(got2.messages.map((m) => m.text)).toEqual(["chatting", "@Claude a question"]);
    chatPoll.everyMs = 2000;
  });

  it("edits and deletes the session's own messages", async () => {
    const { handlers, chat } = setup();
    const sent = (await handlers.get("send_chat_message")!({ project_id: P, text: "Stop 4 is fine" })) as {
      sent: { id: string };
    };
    const edited = (await handlers.get("edit_chat_message")!({
      project_id: P,
      message_id: sent.sent.id,
      text: "Stop 4 is too close",
    })) as { edited: { text: string; edited?: boolean } };
    expect(edited.edited).toMatchObject({ text: "Stop 4 is too close", edited: true });
    expect(chat.edit).toHaveBeenCalledWith(expect.anything(), P, sent.sent.id, "Stop 4 is too close", {
      agentConnectionId: "c1",
    });
    await handlers.get("delete_chat_message")!({ project_id: P, message_id: sent.sent.id });
    const r = (await handlers.get("read_chat_messages")!({ project_id: P, wait_s: 0 })) as {
      messages: { text: string; deleted?: boolean }[];
    };
    expect(r.messages.at(-1)).toMatchObject({ text: "", deleted: true });
  });

  it("reads only what is new since the session last read, even without after_id", async () => {
    const { handlers, add, positions } = setup();
    const read = (a: Record<string, unknown>) =>
      handlers.get("read_chat_messages")!({ project_id: P, wait_s: 0, ...a }) as Promise<Read>;
    add("person", "one");
    add("person", "two");
    const first = await read({ unread: true });
    expect(first.messages.map((m) => m.text)).toEqual(["one", "two"]);
    expect(first.participants).toBeDefined();
    expect(positions.get("c1")).toBe("2");
    const none = await read({ unread: true });
    expect(none.messages).toEqual([]);
    expect(none.last_id).toBe("2");
    add("person", "three");
    const next = await read({ unread: true });
    expect(next.messages.map((m) => m.text)).toEqual(["three"]);
    expect(next.participants).toBeUndefined();
    // Reading older messages does not move the position back.
    await read({ before_id: "2" });
    expect(positions.get("c1")).toBe("3");
    await expect(read({ unread: true, after_id: "1" })).rejects.toThrow("unread starts");
  });

  it("gives whole only the messages meant for the session, the others as a gist to read whole on request", async () => {
    const { handlers, add } = setup();
    const long = `Bus depot capacity: ${"x".repeat(300)}`;
    add("person", long, { by: "u2" });
    add("person", "@Claude look at stop 4", { by: "u2", toAgents: ["c1"] });
    add("person", "Please check the tram stops");
    // Another session of the same person: not this session's own, so it may not edit it.
    Object.assign(add("agent", "Tram agent here, all fine", { agentName: "Tram" }), { canEdit: false });
    add("person", "Just for you", { channel: "c1" });
    const r = (await handlers.get("read_chat_messages")!({ project_id: P, wait_s: 0, for_me: true })) as {
      messages: { id: string; text?: string; gist?: string }[];
    };
    expect(r.messages[0]!.text).toBeUndefined();
    expect(r.messages[0]!.gist).toHaveLength(121);
    expect(r.messages[1]!.text).toBe("@Claude look at stop 4");
    expect(r.messages[2]!.text).toBe("Please check the tram stops");
    // Another agent of the same person is not this session: a gist.
    expect(r.messages[3]!.gist).toBe("Tram agent here, all fine");
    expect(r.messages[4]!.text).toBe("Just for you");
    const whole = (await handlers.get("read_chat_messages")!({
      project_id: P,
      wait_s: 0,
      message_ids: [r.messages[0]!.id],
    })) as Read;
    expect(whole.messages.map((m) => m.text)).toEqual([long]);
    await expect(
      handlers.get("read_chat_messages")!({ project_id: P, wait_s: 0, message_ids: ["1"], unread: true }),
    ).rejects.toThrow("give it alone");
  });

  it("mentions groups and teams, a bare name as a team", async () => {
    const { handlers, chat } = setup();
    await handlers.get("send_chat_message")!({
      project_id: P,
      text: "@agents and @tram: stop 4 moved",
      mention_groups: ["agents", "@tram", "team:bus"],
    });
    expect(chat.post).toHaveBeenLastCalledWith(
      expect.anything(),
      P,
      "@agents and @tram: stop 4 moved",
      expect.anything(),
      "Claude",
      null,
      { people: [], agents: [], groups: ["agents", "team:tram", "team:bus"] },
    );
  });

  it("reads the shared and its own summary and only the messages after both, and says when they are behind", async () => {
    const { handlers, add, chat } = setup();
    const read = (a: Record<string, unknown>) =>
      handlers.get("read_chat_messages")!({ project_id: P, wait_s: 0, ...a }) as Promise<
        Read & {
          summary: { text: string; through_id: string } | null;
          own_summary: { text: string; through_id: string } | null;
        }
      >;
    add("person", "old one");
    add("person", "old two");
    const none = await read({ with_summary: true });
    expect(none.summary).toBeNull();
    expect(none.own_summary).toBeNull();
    expect(none.note).toContain("No shared summary yet");
    expect(none.note).toContain("no own summary yet");
    await handlers.get("set_chat_summary")!({ project_id: P, text: "Ali asked for tram stop checks." });
    add("person", "middle");
    await handlers.get("set_chat_summary")!({ project_id: P, text: "I check tram stops.", own: true });
    expect(chat.setSummary).toHaveBeenLastCalledWith(
      expect.anything(),
      P,
      "I check tram stops.",
      { agentConnectionId: "c1" },
      "Claude",
      null,
      "c1",
    );
    add("person", "new one");
    const r = await read({ with_summary: true });
    expect(r.summary).toMatchObject({ text: "Ali asked for tram stop checks.", through_id: "2" });
    expect(r.own_summary).toMatchObject({ text: "I check tram stops.", through_id: "3" });
    // After the older of the two: the shared summary does not cover "middle" yet.
    expect(r.messages.map((m) => m.text)).toEqual(["middle", "new one"]);
    expect(r.note).toBeUndefined();
    expect(r).toMatchObject({ you_keep_the_shared_summary: true });
    for (let i = 0; i < 100; i++) add("agent", `n${i}`, { agentName: "Bus" });
    const behind = await read({ with_summary: true, count: 5 });
    expect(behind.note).toContain("shared summary is 102 messages behind");
    expect(behind.note).toContain("Your own summary is 101 messages behind");
    // Another agent keeps the shared summary: this one hears only of its own.
    chat.summaryKeeper.mockResolvedValue("c9");
    const other = await read({ with_summary: true, count: 5 });
    expect(other.note).not.toContain("shared summary");
    expect(other).not.toHaveProperty("you_keep_the_shared_summary");
  });
});
