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

const msg = (id: number, author: AgentChatMessage["author"], body: string): AgentChatMessage => ({
  id: String(id),
  author,
  agentName: author === "agent" ? "Claude" : null,
  body,
  at: "2026-12-09T10:00:00Z",
});

describe("the console's Agents tab", () => {
  it("shows the chat, counts new agent messages and sends what the person writes", async () => {
    const send = vi.fn(async () => {});
    const setOpen = vi.fn();
    const chat: AgentChat = {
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
    await waitFor(() => expect(send).toHaveBeenCalledWith("Move them apart"));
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
    await act(async () => result.current!.send("More"));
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
