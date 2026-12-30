import { ForbiddenException } from "@nestjs/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "../src/agents/chat.service";
import { railwayPoll, registerWaitTools } from "../src/agents/wait.tools";

const P = "11111111-1111-4111-8111-111111111111";

// Tool answers are JSON; the tests read into them freely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

/** Purpose: wait_for_railway_change over a railway version and a chat kept in memory, as the agent session c1. */
function setup(o: { chat?: boolean; chatClosed?: boolean } = {}) {
  const railway: { version: number | null; proposal?: { id: string; version: number } } = { version: 7 };
  const messages: ChatMessage[] = [];
  let next = 1;
  const add = (author: ChatMessage["author"], body: string, x: Partial<ChatMessage> = {}) => {
    messages.push({
      id: String(next++),
      author,
      agentName: author === "agent" ? "other" : null,
      personName: "Ali",
      mine: true,
      channel: null,
      body,
      mentions: { people: [], agents: [] },
      toReader: false,
      at: new Date(0).toISOString(),
      editedAt: null,
      deleted: false,
      canEdit: false,
      canDelete: false,
      ...x,
    } as ChatMessage);
  };
  const projects = {
    drawingHead: vi.fn(async () =>
      railway.version === null
        ? { version: null }
        : {
            version: railway.version,
            updatedAt: new Date(0).toISOString(),
            updatedBy: { id: "u1", displayName: "Ali" },
            ...(railway.proposal ? { proposal: { ...railway.proposal } } : {}),
          },
    ),
  };
  const chat = {
    page: vi.fn(async (_a: unknown, _p: string, range: { after?: string }) => {
      if (o.chatClosed || (o.chatClosed === undefined && closed.now))
        throw new ForbiddenException("Only members of this project have its agents chat.");
      const all = messages.filter((m) => !range.after || Number(m.id) > Number(range.after));
      return range.after
        ? { messages: all.slice(0, 2), hasOlder: false, hasNewer: all.length > 2, changes: [], now: "" }
        : { messages: all.slice(-200), hasOlder: false, changes: [], now: "" };
    }),
  };
  const closed = { now: false };
  let handler: (a: Record<string, unknown>) => Promise<unknown> = async () => undefined;
  registerWaitTools(
    {
      server: {
        registerTool: (n: string, _d: unknown, f: (a: Record<string, unknown>) => Promise<unknown>) => {
          expect(n).toBe("wait_for_railway_change");
          handler = f;
        },
      },
      userId: "u1",
      role: "user",
      connectionId: "c1",
      clientName: "Claude",
      requestId: null,
      run: (_s: string, f: unknown) => f,
    } as never,
    { projects: projects as never, ...(o.chat === false ? {} : { chat: chat as never }) },
  );
  const call = (a: Record<string, unknown>) =>
    handler({ project_id: P, chat: "for_me", timeout_s: 5, ...a }) as Promise<Loose>;
  return { railway, add, call, projects, chat, closed };
}

describe("wait_for_railway_change", () => {
  const every = railwayPoll.everyMs;
  beforeEach(() => {
    railwayPoll.everyMs = 5;
  });
  afterEach(() => {
    railwayPoll.everyMs = every;
  });

  it("answers at once when the railway is already past since_version", async () => {
    const { call } = setup();
    const r = await call({ since_version: 5 });
    expect(r.changed).toBe(true);
    expect(r.railway).toEqual({
      changed: true,
      version: 7,
      since_version: 5,
      saved_at: new Date(0).toISOString(),
      saved_by: "Ali",
    });
    expect(r.note).toBeUndefined();
  });

  it("waits until the railway is saved again", async () => {
    const { call, railway, projects } = setup();
    setTimeout(() => (railway.version = 8), 30);
    const r = await call({ since_version: 7 });
    expect(r.changed).toBe(true);
    expect(r.railway.version).toBe(8);
    expect(r.chat.changed).toBe(false);
    expect(projects.drawingHead.mock.calls.length).toBeGreaterThan(1);
  });

  it("gives up after timeout_s with changed false and the chat position", async () => {
    const { call, add } = setup();
    add("agent", "older status line");
    const r = await call({ since_version: 7, timeout_s: 1 });
    expect(r.changed).toBe(false);
    expect(r.waited_s).toBeGreaterThanOrEqual(1);
    expect(r.chat).toEqual({ changed: false, new_messages: 0, for_you: 0, chat_last_id: "1" });
    expect(r.note).toContain("call wait_for_railway_change again");
  });

  it("treats a railway never saved as since_version null", async () => {
    const { call, railway } = setup();
    railway.version = null;
    const r = await call({ since_version: null, timeout_s: 1 });
    expect(r.changed).toBe(false);
    expect(r.railway).toEqual({ changed: false, version: null, since_version: null });
    railway.version = 1;
    expect((await call({ since_version: null })).railway.changed).toBe(true);
  });

  it("wakes for a message from the person or one that mentions it, not for other agents' status lines", async () => {
    const { call, add } = setup();
    setTimeout(() => add("agent", "no save"), 10);
    setTimeout(() => add("agent", "my own line", { canEdit: true }), 15);
    setTimeout(() => add("agent", "@c1 look at t1360", { toReader: true }), 40);
    const r = await call({ since_version: 7 });
    expect(r.changed).toBe(true);
    expect(r.railway.changed).toBe(false);
    expect(r.chat).toEqual({ changed: true, new_messages: 2, for_you: 1, chat_last_id: "3" });
  });

  it("with chat any wakes for any message but its own, and with off for none", async () => {
    const { call, add } = setup();
    add("agent", "my own line", { canEdit: true });
    add("agent", "no save");
    add("person", "from another member", { mine: false });
    const any = await call({ since_version: 7, chat: "any", chat_after_id: "0" });
    // The first page (two here) already wakes it; the rest come on the next call.
    expect(any.chat).toEqual({ changed: true, new_messages: 1, for_you: 0, chat_last_id: "2" });
    const off = await call({ since_version: 7, chat: "off", chat_after_id: "0", timeout_s: 1 });
    expect(off.changed).toBe(false);
    expect(off.chat).toBeUndefined();
  });

  it("reads on past a full page, one page a look, so nothing is missed between calls", async () => {
    const { call, add, chat } = setup();
    add("agent", "a");
    add("agent", "b");
    add("person", "please stop", {});
    const r = await call({ since_version: 7, chat_after_id: "0" });
    expect(r.chat).toEqual({ changed: true, new_messages: 3, for_you: 1, chat_last_id: "3" });
    expect(chat.page.mock.calls.map((c) => (c[2] as { after?: string }).after)).toEqual(["0", "2"]);
  });

  it("lets an agent that proposes give its proposal's version or the project's own", async () => {
    const { call, railway } = setup();
    railway.proposal = { id: "p1", version: 12 };
    const ownVersion = await call({ since_version: 12, timeout_s: 1 });
    expect(ownVersion.changed).toBe(false);
    expect(ownVersion.railway).toMatchObject({ version: 7, your_proposal: { id: "p1", version: 12 } });
    expect((await call({ since_version: 7, timeout_s: 1 })).changed).toBe(false);
    // A save into the proposal, or of the project's own railway, ends the wait.
    setTimeout(() => (railway.proposal = { id: "p1", version: 13 }), 20);
    const proposed = await call({ since_version: 12 });
    expect(proposed.railway).toMatchObject({ changed: true, your_proposal: { version: 13 } });
    setTimeout(() => (railway.version = 8), 20);
    expect((await call({ since_version: 13 })).railway).toMatchObject({ changed: true, version: 8 });
    // An older version than both answers at once.
    expect((await call({ since_version: 5 })).railway.changed).toBe(true);
  });

  it("waits for the railway alone where the chat is closed to the caller or not offered", async () => {
    const closed = await setup({ chatClosed: true }).call({ since_version: 5 });
    expect(closed.chat).toEqual({ watched: false, why: expect.stringContaining("Only members") });
    expect(closed.changed).toBe(true);
    // A chat_after_id given by a non-member: the railway alone too, not a refusal.
    const given = await setup({ chatClosed: true }).call({
      since_version: 7,
      chat_after_id: "4",
      timeout_s: 1,
    });
    expect(given.changed).toBe(false);
    expect(given.chat).toMatchObject({ watched: false });
    const none = await setup({ chat: false }).call({ since_version: 7, timeout_s: 1 });
    expect(none.changed).toBe(false);
    expect(none.chat).toBeUndefined();
  });
});
