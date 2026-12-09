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
  const chat = {
    list: vi.fn(async (_a: unknown, _p: string, after: string | null, r: ChatReader) =>
      messages
        .filter(
          (m) =>
            (!after || Number(m.id) > Number(after)) &&
            (!m.channel || (m.mine && m.channel === r.agentConnectionId)),
        )
        .map((m) => ({ ...m, toReader: m.mentions.agents.includes(r.agentConnectionId ?? "") })),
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
  return { handlers, chat, add };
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
});
