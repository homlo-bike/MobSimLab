import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AgentChat,
  type AgentChatApi,
  type AgentChatMessage,
  type ChatSummary,
  useAgentChat,
} from "../src/features/agent-chat/chat";
import { MessageConsole, MessageConsoleProvider } from "../src/shell/messageConsole";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const msg = (
  id: number,
  author: AgentChatMessage["author"],
  body: string,
  o: Partial<AgentChatMessage> = {},
): AgentChatMessage => ({
  id: String(id),
  author,
  agentName: author === "agent" ? "Claude" : null,
  personName: "Ali",
  mine: true,
  channel: null,
  body,
  mentions: { people: [], agents: [] },
  toReader: false,
  at: "2026-12-09T10:00:00Z",
  editedAt: null,
  deleted: false,
  canEdit: author === "person",
  canDelete: author === "person",
  ...o,
});

const base = {
  agents: [],
  participants: { people: [], agents: [] },
  shared: false,
  canShare: false,
  canWriteShared: true,
  canUseAgents: true,
  summary: null as ChatSummary | null,
  agentSummaries: {} as Record<string, ChatSummary>,
  summaryKeeper: null as string | null,
  summaryFallback: null as string | null,
  summaryKeptBy: null as string | null,
  keepDays: null as number | null,
  clearedAt: null as string | null,
  canClearOwn: true,
  canClearShared: false,
  setKeepDays: vi.fn<(days: number | null) => Promise<void>>(async () => {}),
  clear: vi.fn<(chat: "own" | "shared") => Promise<void>>(async () => {}),
  setSummaryKeeper: vi.fn(async () => {}),
  setShared: vi.fn(async () => {}),
  setSummary: vi.fn(async () => {}),
  unseenMentions: 0,
  hasOlder: false,
  loadOlder: vi.fn(async () => {}),
  edit: vi.fn(async () => {}),
  remove: vi.fn(async () => {}),
};

describe("the console's Agents tab", () => {
  it("shows the chat, counts new agent messages and sends what the person writes", async () => {
    const send = vi.fn(async () => {});
    const setOpen = vi.fn();
    const chat: AgentChat = {
      ...base,
      messages: [msg(1, "person", "Check the stops"), msg(2, "agent", "Two are too close")],
      unseen: 1,
      send,
      setOpen,
    };
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <MessageConsole agentChat={chat} />
      </MessageConsoleProvider>,
    );
    const tab = screen.getByTestId("console-agents-tab");
    expect(tab.getAttribute("aria-label")).toBe("Agents: 1 new");
    fireEvent.click(tab);
    expect(setOpen).toHaveBeenLastCalledWith(true);
    const log = screen.getByTestId("agent-chat");
    expect(log.textContent).toContain("You");
    expect(log.textContent).toContain("Claude");
    expect(log.textContent).toContain("Two are too close");
    fireEvent.change(screen.getByRole("textbox", { name: "Write to your agents in this project" }), {
      target: { value: "Move them apart" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith("Move them apart", null, undefined));
  });

  it("gives the chat room for its messages and the box to write on a phone", () => {
    const width = window.innerWidth;
    const room = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    window.innerWidth = 390;
    try {
      const chat: AgentChat = {
        ...base,
        messages: [],
        unseen: 0,
        send: vi.fn(async () => {}),
        setOpen: vi.fn(),
      };
      localStorage.setItem("mobsimlab.console.open", "1");
      render(
        <MessageConsoleProvider on kinds={undefined} agents={false}>
          <div>
            <MessageConsole agentChat={chat} />
          </div>
        </MessageConsoleProvider>,
      );
      const box = screen.getByTestId("message-console");
      const edge = screen.getByTestId("console-resize");
      // The messages keep to 40% of the room, so the map keeps most of the screen.
      fireEvent.keyDown(edge, { key: "End" });
      expect(edge.getAttribute("aria-valuenow")).toBe("240");
      expect(box.className).toContain("max-h-[40%]");
      // The chat may take 75%, and opens at least 24rem tall (or that share), however short it was left.
      fireEvent.click(screen.getByTestId("console-agents-tab"));
      fireEvent.keyDown(edge, { key: "End" });
      expect(edge.getAttribute("aria-valuenow")).toBe("450");
      expect(box.className).toContain("max-h-[75%]");
      expect(box.className).toContain("min-h-[min(24rem,75%)]");
      expect(screen.getByRole("textbox", { name: "Write to your agents in this project" })).toBeTruthy();
    } finally {
      window.innerWidth = width;
      room.mockRestore();
    }
  });

  it("has no tab without a chat", () => {
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <MessageConsole />
      </MessageConsoleProvider>,
    );
    expect(screen.queryByTestId("console-agents-tab")).toBeNull();
  });
});

describe("following the chat", () => {
  const NOW = "2026-12-09T10:00:05.000Z";
  it("loads the chat, asks for newer messages and changes only, and is null when the person has no chat", async () => {
    const list = vi.fn(async (after: string | null) => ({
      ...base,
      messages: after
        ? []
        : [msg(1, "person", "Hi"), msg(2, "agent", "Hello", { mine: false, toReader: true })],
      changes: after ? [msg(1, "person", "", { deleted: true })] : [],
      hasOlder: false,
      now: NOW,
    }));
    const post = vi.fn(async (text: string) => ({ message: msg(3, "person", text) }));
    const api = { list, post } as unknown as AgentChatApi;
    const { result } = renderHook(() => useAgentChat(api, "p1"));
    await waitFor(() => expect(result.current?.messages).toHaveLength(2));
    expect(result.current?.unseen).toBe(1);
    expect(result.current?.unseenMentions).toBe(1);
    await act(async () => result.current!.send("More", null));
    expect(result.current?.messages.map((m) => m.body)).toEqual(["Hi", "Hello", "More"]);
    // Opening the tab marks the agent's message seen, and reads again: an edit or deletion replaces the message.
    act(() => result.current!.setOpen(true));
    await waitFor(() => expect(result.current?.unseen).toBe(0));
    await waitFor(() => expect(list).toHaveBeenCalledWith("2", NOW));
    await waitFor(() => expect(result.current?.messages[0]?.deleted).toBe(true));

    const refused = {
      list: vi.fn(async () => Promise.reject(new Error("403"))),
      post,
    } as unknown as AgentChatApi;
    const none = renderHook(() => useAgentChat(refused, "p1"));
    await waitFor(() => expect(refused.list).toHaveBeenCalled());
    expect(none.result.current).toBeNull();
  });

  it("reads at once when the live connection pings, and loads older messages", async () => {
    let newest = 302;
    const list = vi.fn(async (after: string | null, _since?: string | null, before?: string | null) => ({
      ...base,
      messages: before
        ? [msg(100, "agent", "old", { mine: false })]
        : after
          ? newest > Number(after)
            ? [msg(newest, "agent", "new", { mine: false })]
            : []
          : [msg(301, "person", "Hi"), msg(302, "agent", "Hello", { mine: false })],
      changes: [],
      hasOlder: !before && !after,
      now: NOW,
    }));
    const api = { list } as unknown as AgentChatApi;
    const { result, rerender } = renderHook(
      ({ ping }) => useAgentChat(api, "p1", { ping, connected: true }),
      {
        initialProps: { ping: 0 },
      },
    );
    await waitFor(() => expect(result.current?.messages).toHaveLength(2));
    expect(result.current?.hasOlder).toBe(true);
    newest = 303;
    rerender({ ping: 1 });
    await waitFor(() => expect(result.current?.messages.map((m) => m.body)).toContain("new"));
    await act(async () => result.current!.loadOlder());
    expect(list).toHaveBeenCalledWith(null, null, "301");
    expect(result.current?.messages[0]?.body).toBe("old");
    expect(result.current?.hasOlder).toBe(false);
  });
});

describe("tabs, mentions, filter and search", () => {
  const C2 = "c2";
  const chat = (o: Partial<AgentChat> = {}): AgentChat => ({
    ...base,
    agents: [{ id: C2, name: "Tram agent" }],
    participants: {
      people: [
        { id: "u1", name: "Ali" },
        { id: "u2", name: "Bea" },
      ],
      agents: [{ id: C2, name: "Tram agent", personName: "Ali" }],
    },
    shared: true,
    messages: [
      msg(1, "person", "Hello all", { mine: false, personName: "Bea" }),
      msg(2, "agent", "Stops checked", { agentName: "Bus agent", mine: false, personName: "Bea" }),
      msg(3, "person", "@Ali look", { mine: false, personName: "Bea", toReader: true }),
      msg(4, "person", "Only for the tram agent", { channel: C2 }),
    ],
    unseen: 0,
    send: vi.fn(async () => {}),
    setOpen: vi.fn(),
    ...o,
  });
  const open = (c: AgentChat) => {
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <MessageConsole agentChat={c} />
      </MessageConsoleProvider>,
    );
    fireEvent.click(screen.getByTestId("console-agents-tab"));
  };

  it("shows the shared tab, a private tab per agent, and names other members' agents", () => {
    const c = chat();
    open(c);
    expect(screen.getByTestId("console-agents-tab").textContent).toContain("Chat");
    const log = screen.getByTestId("agent-chat");
    expect(log.textContent).toContain("Bus agent · agent of Bea");
    expect(log.textContent).not.toContain("Only for the tram agent");
    expect(log.querySelectorAll("[data-to-me]")).toHaveLength(1);
    fireEvent.click(screen.getByRole("tab", { name: "Tram agent" }));
    expect(screen.getByTestId("agent-chat").textContent).toContain("Only for the tram agent");
    expect(screen.getByTestId("agent-chat").textContent).not.toContain("Hello all");
  });

  it("shows the writer's name once over messages they send in a row, and again after a pause", () => {
    const at = (min: number) => `2026-12-09T10:${String(min).padStart(2, "0")}:00Z`;
    const bea = { mine: false, personName: "Bea" };
    open(
      chat({
        messages: [
          msg(1, "person", "First", { ...bea, at: at(0) }),
          msg(2, "person", "Second", { ...bea, at: at(1) }),
          msg(3, "person", "Third", { ...bea, at: at(30) }),
        ],
      }),
    );
    const names = [...screen.getByTestId("agent-chat").querySelectorAll("li .truncate")].map(
      (e) => e.textContent,
    );
    expect(names).toEqual(["Bea", "Bea"]);
  });

  it("filters and searches", () => {
    open(chat());
    fireEvent.change(screen.getByTestId("agent-chat-filter"), { target: { value: "agents" } });
    expect(screen.getByTestId("agent-chat").textContent).toContain("Stops checked");
    expect(screen.getByTestId("agent-chat").textContent).not.toContain("Hello all");
    fireEvent.change(screen.getByTestId("agent-chat-filter"), { target: { value: "toMe" } });
    expect(screen.getByTestId("agent-chat").textContent).toContain("@Ali look");
    expect(screen.getByTestId("agent-chat").textContent).not.toContain("Stops checked");
    fireEvent.change(screen.getByTestId("agent-chat-filter"), { target: { value: "all" } });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search the chat" }), {
      target: { value: "hello" },
    });
    expect(screen.getByTestId("agent-chat").textContent).toContain("Hello all");
    expect(screen.getByTestId("agent-chat").textContent).not.toContain("@Ali look");
  });

  it("suggests names after @ and sends who a message mentions", async () => {
    const c = chat();
    open(c);
    const box = screen.getByRole("textbox", {
      name: "Write to everyone in this project; type @ to mention someone",
    });
    fireEvent.change(box, { target: { value: "Please @Tr" } });
    fireEvent.click(screen.getByRole("option", { name: "@Tram agent · Ali" }));
    expect((box as HTMLInputElement).value).toBe("Please @Tram agent ");
    fireEvent.change(box, { target: { value: "Please @Tram agent and @Bea check" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(c.send).toHaveBeenCalledWith("Please @Tram agent and @Bea check", null, {
        people: ["u2"],
        agents: [C2],
      }),
    );
  });

  it("offers @all, @users, @agents and teams, and sends them as groups", async () => {
    const c = chat({
      participants: {
        people: [{ id: "u2", name: "Bea" }],
        agents: [{ id: C2, name: "Tram agent", personName: "Ali", teams: ["tram"] }],
      },
    });
    open(c);
    const box = screen.getByRole("textbox", {
      name: "Write to everyone in this project; type @ to mention someone",
    });
    fireEvent.change(box, { target: { value: "Hi @a" } });
    expect(screen.getByRole("option", { name: "@all · everyone" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "@agents · agents" })).toBeTruthy();
    fireEvent.change(box, { target: { value: "Hi @tr" } });
    expect(screen.getByRole("option", { name: "@tram · team" })).toBeTruthy();
    fireEvent.change(box, { target: { value: "@agents and @tram: stop 4 moved, thanks @allison" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(c.send).toHaveBeenCalledWith("@agents and @tram: stop 4 moved, thanks @allison", null, {
        people: [],
        agents: [],
        groups: ["agents", "team:tram"],
      }),
    );
  });

  it("pins the running summary above the shared tab, and lets a writer edit it", async () => {
    const setSummary = vi.fn(async () => {});
    const summary: ChatSummary = {
      text: "Ali asked for tram stop checks.",
      throughId: "2",
      by: "Coordinator",
      byAgent: true,
      at: "2026-12-10T10:00:00Z",
      newerMessages: 3,
    };
    open(chat({ summary, setSummary }));
    const card = screen.getByTestId("agent-chat-summary");
    expect(card.textContent).toContain("Summary");
    expect(card.textContent).toContain("Coordinator");
    expect(card.textContent).toContain("3 new");
    expect(card.textContent).toContain("Ali asked for tram stop checks.");
    fireEvent.click(within(screen.getByTestId("agent-chat-summary")).getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Summary" }), {
      target: { value: "Ali asked for tram and bus stop checks." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(setSummary).toHaveBeenCalledWith("Ali asked for tram and bus stop checks.", undefined),
    );
  });

  it("pins an agent's own summary in its private tab, and the person edits it", async () => {
    const setSummary = vi.fn(async () => {});
    const own: ChatSummary = {
      text: "Ali wants tram stops checked.",
      throughId: "4",
      by: "Tram agent",
      byAgent: true,
      at: "2026-12-10T10:00:00Z",
      newerMessages: 0,
    };
    open(chat({ agentSummaries: { [C2]: own }, setSummary }));
    // The All tab has no shared summary here.
    expect(screen.queryByTestId("agent-chat-summary")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Tram agent" }));
    expect(screen.getByTestId("agent-chat-summary").textContent).toContain("Tram agent: own summary");
    fireEvent.click(within(screen.getByTestId("agent-chat-summary")).getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Tram agent: own summary" }), {
      target: { value: "Ali wants tram and bus stops checked." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(setSummary).toHaveBeenCalledWith("Ali wants tram and bus stops checked.", C2));
  });

  it("keeps a reader who may not write from writing in the shared tab", () => {
    open(chat({ canWriteShared: false }));
    expect(screen.getByText("Your role on this project can read this tab but not write in it.")).toBeTruthy();
    expect(
      (
        screen.getByRole("textbox", {
          name: "Write to everyone in this project; type @ to mention someone",
        }) as HTMLInputElement
      ).disabled,
    ).toBe(true);
  });
});

describe("Project preferences: the project chat", () => {
  it("lets an Owner open the shared tab, and tells others only Owners change it", async () => {
    const { AgentChatSharing } = await import("../src/features/agent-chat/AgentChatPanel");
    const setShared = vi.fn(async () => {});
    const c = {
      ...base,
      canShare: true,
      setShared,
      messages: [],
      unseen: 0,
      send: vi.fn(),
      setOpen: vi.fn(),
    };
    const setSummaryKeeper = vi.fn(async () => {});
    const { unmount } = render(
      <AgentChatSharing
        chat={{
          ...c,
          setSummaryKeeper,
          participants: { people: [], agents: [{ id: "c2", name: "Tram agent", personName: "Ali" }] },
        }}
      />,
    );
    // Owners choose the summary agent and its fallback.
    fireEvent.change(screen.getByRole("combobox", { name: "Summary agent" }), { target: { value: "c2" } });
    await waitFor(() => expect(setSummaryKeeper).toHaveBeenCalledWith("c2", null));
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Open the All tab to every member and all their agents" }),
    );
    await waitFor(() => expect(setShared).toHaveBeenCalledWith(true));
    unmount();
    render(<AgentChatSharing chat={{ ...c, canShare: false }} />);
    expect(
      (
        screen.getByRole("checkbox", {
          name: "Open the All tab to every member and all their agents",
        }) as HTMLInputElement
      ).disabled,
    ).toBe(true);
    expect(screen.getByText("Only the project's Owners change this.")).toBeTruthy();
  });

  it("asks before a shorter time limit deletes messages, and sets a longer one at once (Owners)", async () => {
    const { AgentChatSharing } = await import("../src/features/agent-chat/AgentChatPanel");
    const setKeepDays = vi.fn<(days: number | null) => Promise<void>>(async () => {});
    const chat = {
      ...base,
      canShare: true,
      keepDays: 90,
      setKeepDays,
      messages: [],
      unseen: 0,
      send: vi.fn(),
      setOpen: vi.fn(),
    };
    const { unmount } = render(<AgentChatSharing chat={chat} />);
    const keep = screen.getByRole("combobox", { name: "Keep messages for" }) as HTMLSelectElement;
    expect(keep.value).toBe("90");
    // Longer: nothing is deleted, so no question.
    fireEvent.change(keep, { target: { value: "365" } });
    await waitFor(() => expect(setKeepDays).toHaveBeenCalledWith(365));
    fireEvent.change(keep, { target: { value: "" } });
    await waitFor(() => expect(setKeepDays).toHaveBeenCalledWith(null));
    // Shorter: asks first, and Cancel changes nothing.
    setKeepDays.mockClear();
    fireEvent.change(keep, { target: { value: "30" } });
    expect(screen.getByRole("alertdialog").textContent).toContain("Keep messages for 30 days?");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(setKeepDays).not.toHaveBeenCalled();
    fireEvent.change(keep, { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(setKeepDays).toHaveBeenCalledWith(30));
    unmount();
    // Only Owners change it.
    render(<AgentChatSharing chat={{ ...chat, canShare: false }} />);
    expect((screen.getByRole("combobox", { name: "Keep messages for" }) as HTMLSelectElement).disabled).toBe(
      true,
    );
  });

  it("deletes a chat history after asking: one's own, and the All tab open to everyone for Owners", async () => {
    const { AgentChatSharing } = await import("../src/features/agent-chat/AgentChatPanel");
    const clear = vi.fn<(chat: "own" | "shared") => Promise<void>>(async () => {});
    const chat = { ...base, clear, messages: [], unseen: 0, send: vi.fn(), setOpen: vi.fn() };
    const { unmount } = render(<AgentChatSharing chat={chat} />);
    expect(screen.queryByRole("button", { name: "Delete project chat" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Delete my chat" }));
    expect(screen.getByRole("alertdialog").textContent).toContain("the All tab and private tabs");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(clear).toHaveBeenCalledWith("own"));
    expect(await screen.findByText("Chat history deleted.")).toBeTruthy();
    unmount();
    clear.mockClear();
    render(<AgentChatSharing chat={{ ...chat, shared: true, canShare: true, canClearShared: true }} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete my chat" }));
    // While the All tab is open to everyone, one's own history is the private tabs only.
    expect(screen.getByRole("alertdialog").textContent).toContain("The All tab open to everyone stays.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete project chat" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(clear).toHaveBeenCalledWith("shared"));
    expect(clear).toHaveBeenCalledTimes(1);
  });
});

describe("editing, deleting, older messages and the mention count", () => {
  it("edits and deletes own messages, loads older ones, and shows mentions on the tab", async () => {
    const edit = vi.fn(async () => {});
    const remove = vi.fn(async () => {});
    const loadOlder = vi.fn(async () => {});
    const c: AgentChat = {
      ...base,
      edit,
      remove,
      loadOlder,
      hasOlder: true,
      unseen: 2,
      unseenMentions: 1,
      messages: [
        msg(1, "person", "My note"),
        msg(2, "agent", "Agent note", { mine: false, canEdit: false, canDelete: false }),
        msg(3, "person", "", { deleted: true, canEdit: false, canDelete: false }),
        msg(4, "person", "Fixed text", { editedAt: "2026-12-09T10:01:00Z" }),
      ],
      send: vi.fn(async () => {}),
      setOpen: vi.fn(),
    };
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <MessageConsole agentChat={c} />
      </MessageConsoleProvider>,
    );
    const tab = screen.getByTestId("console-agents-tab");
    expect(tab.getAttribute("aria-label")).toBe("Agents: 2 new, 1 mentioning you");
    expect(screen.getByTestId("console-agents-mentions").textContent).toBe("@1");
    fireEvent.click(tab);
    const log = screen.getByTestId("agent-chat");
    expect(log.textContent).toContain("Message deleted");
    expect(log.textContent).toContain("(edited)");
    // Only own messages have Edit and Delete.
    expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[0]!);
    fireEvent.change(screen.getByRole("textbox", { name: "Edit the message" }), {
      target: { value: "My new note" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(edit).toHaveBeenCalledWith("1", "My new note"));
    // Delete asks in the row first, and Cancel keeps the message.
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0]!);
    const ask = screen.getByRole("alertdialog");
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0]!);
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith("1"));
    fireEvent.click(screen.getByRole("button", { name: "Load older messages" }));
    await waitFor(() => expect(loadOlder).toHaveBeenCalled());
    vi.unstubAllGlobals();
  });
});
