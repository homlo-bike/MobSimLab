import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AgentChat,
  type AgentChatApi,
  type AgentChatMessage,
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
  ...o,
});

const base = {
  agents: [],
  participants: { people: [], agents: [] },
  shared: false,
  canShare: false,
  canWriteShared: true,
  canUseAgents: true,
  setShared: vi.fn(async () => {}),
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
  it("loads the chat, asks for newer messages only, and is null when the person has no chat", async () => {
    const list = vi.fn(async (after: string | null) => ({
      messages: after ? [] : [msg(1, "person", "Hi"), msg(2, "agent", "Hello")],
    }));
    const post = vi.fn(async (text: string) => ({ message: msg(3, "person", text) }));
    const api = { list, post } as unknown as AgentChatApi;
    const { result } = renderHook(() => useAgentChat(api, "p1"));
    await waitFor(() => expect(result.current?.messages).toHaveLength(2));
    expect(result.current?.unseen).toBe(1);
    await act(async () => result.current!.send("More", null));
    expect(result.current?.messages.map((m) => m.body)).toEqual(["Hi", "Hello", "More"]);
    // Opening the tab marks the agent's message seen.
    act(() => result.current!.setOpen(true));
    await waitFor(() => expect(result.current?.unseen).toBe(0));
    await waitFor(() => expect(list).toHaveBeenCalledWith("2"));

    const refused = {
      list: vi.fn(async () => Promise.reject(new Error("403"))),
      post,
    } as unknown as AgentChatApi;
    const none = renderHook(() => useAgentChat(refused, "p1"));
    await waitFor(() => expect(refused.list).toHaveBeenCalled());
    expect(none.result.current).toBeNull();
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
    const { unmount } = render(<AgentChatSharing chat={c} />);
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
});
