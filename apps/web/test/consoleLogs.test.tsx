import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getLogger, setWebLogLevel } from "../src/logging/logger";
import { MessageConsole, MessageConsoleProvider } from "../src/shell/messageConsole";
import { RunsWatcher, runShare } from "../src/projects/RunsWatcher";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
  setWebLogLevel("info");
});

const lines = () =>
  within(screen.getByRole("log"))
    .queryAllByRole("listitem")
    .map((li) => li.textContent ?? "")
    .filter((l) => l !== "No messages yet.");

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }),
  );

describe("message console height", () => {
  it("is changed with the arrow keys on its top edge and kept for the next time", () => {
    const { unmount } = render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <MessageConsole />
      </MessageConsoleProvider>,
    );
    const edge = screen.getByRole("separator", { name: "Drag to change the console's height" });
    expect(edge.getAttribute("aria-valuenow")).toBe("208");
    fireEvent.keyDown(edge, { key: "ArrowUp" });
    fireEvent.keyDown(edge, { key: "ArrowUp" });
    expect(edge.getAttribute("aria-valuenow")).toBe("256");
    expect(screen.getByTestId("message-console").style.height).toBe("256px");
    fireEvent.keyDown(edge, { key: "Home" });
    expect(edge.getAttribute("aria-valuenow")).toBe("96");
    unmount();
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <MessageConsole />
      </MessageConsoleProvider>,
    );
    expect(screen.getByTestId("message-console").style.height).toBe("96px");
  });
});

describe("logs in the message console", () => {
  it("shows no log lines while logs are off", async () => {
    const fetch = vi.fn(() => json({ latest: 0, level: "info", items: [] }));
    vi.stubGlobal("fetch", fetch);
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <MessageConsole />
      </MessageConsoleProvider>,
    );
    getLogger("test").warn("not shown");
    await new Promise((r) => setTimeout(r, 10));
    expect(lines()).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("shows the web app's lines at its level and the server's lines", async () => {
    const fetch = vi.fn((url: string) =>
      url.startsWith("/api/logs/recent")
        ? json({
            latest: 7,
            level: "debug",
            items: [
              { seq: 7, level: "debug", origin: "backend", module: "http", message: "GET /api/x 200 3 ms" },
            ],
          })
        : json({}),
    );
    vi.stubGlobal("fetch", fetch);
    setWebLogLevel("debug");
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false} logs>
        <MessageConsole />
      </MessageConsoleProvider>,
    );
    await waitFor(() => expect(lines().join("\n")).toContain("GET /api/x 200 3 ms"));
    expect(lines()[0]).toContain("Server");
    expect(lines()[0]).toContain("DEBUG");
    act(() => getLogger("map").debug("tiles loaded"));
    await waitFor(() => expect(lines().join("\n")).toContain("tiles loaded"));
    const web = lines().find((l) => l.includes("tiles loaded"))!;
    expect(web).toContain("Web app");
    expect(web).toContain("map");
    act(() => setWebLogLevel("warn"));
    act(() => getLogger("map").info("below the level"));
    await new Promise((r) => setTimeout(r, 10));
    expect(lines().join("\n")).not.toContain("below the level");
  });
});

describe("calculations on the server in the message console", () => {
  it("says when a run starts, how far it is, when it is ready and when it is deleted", async () => {
    let list: { id: string; kind: string; status: string; error: string | null }[] = [
      { id: "old", kind: "road", status: "done", error: null },
    ];
    let progress: unknown = null;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        url.endsWith("/simulation-runs") ? json({ runs: list }) : json({ run: { progress } }),
      ),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <RunsWatcher projectId="p1" />
        <MessageConsole />
      </MessageConsoleProvider>,
    );
    await act(() => vi.advanceTimersByTimeAsync(10));
    // What was there before the page opened is not said.
    expect(lines()).toHaveLength(0);
    list = [{ id: "r1", kind: "capacity", status: "running", error: null }, ...list];
    progress = { step: "variant", n: 3, total: 5 };
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    expect(lines().join("\n")).toContain("Capacity test started on the server.");
    expect(lines().join("\n")).toContain("Capacity test: 50% done.");
    list = [{ ...list[0]!, status: "done" }, list[1]!];
    await act(() => vi.advanceTimersByTimeAsync(3_500));
    expect(lines().join("\n")).toContain("Capacity test is ready.");
    list = [list[0]!];
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    expect(lines().join("\n")).toContain("Road simulation was deleted.");
  });

  it("reads how far a run is from the worker's progress", () => {
    expect(runShare({ step: "streets", done: 1, of: 4 })).toBe(0.25);
    expect(runShare({ step: "simulating", t: 3600, begin: 0, end: 7200 })).toBe(0.5);
    expect(runShare({ step: "planning" })).toBeNull();
    expect(runShare(null)).toBeNull();
  });
});
