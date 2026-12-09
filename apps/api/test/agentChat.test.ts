import { describe, expect, it, vi } from "vitest";
import { chatPoll, registerLiveTools } from "../src/agents/live.tools";
import type { ChatMessage } from "../src/agents/chat.service";

const P = "11111111-1111-4111-8111-111111111111";

/** Purpose: the chat tools over a chat kept in memory; `handlers` by tool name. */
function setup() {
  const messages: ChatMessage[] = [];
  let next = 1;
  const add = (author: ChatMessage["author"], body: string, agentName: string | null = null) => {
    const m = { id: String(next++), author, agentName, body, at: new Date(0).toISOString() };
    messages.push(m);
    return m;
  };
  const chat = {
    list: vi.fn(async (_a: unknown, _p: string, after: string | null) =>
      messages.filter((m) => !after || Number(m.id) > Number(after)),
    ),
    post: vi.fn(async (_a: unknown, _p: string, body: string, agent?: { name: string }) =>
      add("agent", body, agent?.name ?? null),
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

describe("the chat between an agent and its person", () => {
  it("reads the chat after a message, and writes as the session", async () => {
    const { handlers, chat, add } = setup();
    expect([...handlers.keys()].sort()).toEqual(["read_chat_messages", "send_chat_message"]);
    add("person", "Please check the tram stops");
    const r = (await handlers.get("read_chat_messages")!({ project_id: P, wait_s: 0 })) as {
      messages: { from: string; text: string }[];
      last_id: string;
    };
    expect(r.messages).toEqual([
      expect.objectContaining({ from: "person", text: "Please check the tram stops" }),
    ]);
    const sent = (await handlers.get("send_chat_message")!({
      project_id: P,
      text: "Done: two are too close",
    })) as {
      sent: { from: string };
    };
    expect(sent.sent.from).toBe("Claude");
    expect(chat.post).toHaveBeenCalledWith(expect.anything(), P, "Done: two are too close", {
      connectionId: "c1",
      name: "Claude",
    });
    const after = (await handlers.get("read_chat_messages")!({
      project_id: P,
      after_id: r.last_id,
      wait_s: 0,
    })) as {
      messages: { from: string }[];
    };
    expect(after.messages.map((m) => m.from)).toEqual(["Claude"]);
  });

  it("waits for the person's next message, and gives up at the time asked", async () => {
    chatPoll.everyMs = 20;
    const { handlers, add } = setup();
    const t0 = Date.now();
    const none = (await handlers.get("read_chat_messages")!({ project_id: P, wait_s: 1 })) as {
      note?: string;
    };
    expect(Date.now() - t0).toBeGreaterThanOrEqual(900);
    expect(none.note).toContain("No new message");
    const waiting = handlers.get("read_chat_messages")!({ project_id: P, wait_s: 5 });
    setTimeout(() => add("person", "Now look at the depot"), 100);
    const got = (await waiting) as { messages: { text: string }[] };
    expect(got.messages.map((m) => m.text)).toEqual(["Now look at the depot"]);
    chatPoll.everyMs = 2000;
  });
});
