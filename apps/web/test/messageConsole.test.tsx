import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type MessageKind,
  MessageConsole,
  MessageConsoleProvider,
  useConsoleMessage,
  useConsoleNotice,
  useMessageConsole,
} from "../src/shell/messageConsole";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

/** A tool that says things: a hint it holds, and a button that posts a warning. */
function Tool({ hint }: { hint: string | null }) {
  useConsoleMessage("tool", "Street route", hint);
  const { post } = useMessageConsole();
  return (
    <button type="button" onClick={() => post("warning", "Street route", "Click on a straight part.")}>
      warn
    </button>
  );
}

function page(on: boolean, hint: string | null, kinds?: MessageKind[]) {
  return (
    <MessageConsoleProvider on={on} kinds={kinds} agents={false}>
      <Tool hint={hint} />
      <MessageConsole />
    </MessageConsoleProvider>
  );
}

const lines = () =>
  within(screen.getByRole("log"))
    .queryAllByRole("listitem")
    .map((li) => li.textContent ?? "");

describe("message console", () => {
  it("shows nothing and keeps nothing while it is off", () => {
    const { rerender } = render(page(false, "Click on a street to add the next point."));
    expect(screen.queryByTestId("message-console")).toBeNull();
    rerender(page(true, "Click on a street to add the next point."));
    expect(screen.getByTestId("message-console")).toBeTruthy();
    // Only what is said once it is on: the hint the tool holds when the console is switched on.
    expect(lines()).toHaveLength(1);
  });

  it("keeps the messages in order, with their kind and source, and counts a repeat on its line", () => {
    const { rerender } = render(page(true, "Click on a street to add the next point."));
    rerender(page(true, "Drag a point to move it."));
    fireEvent.click(screen.getByRole("button", { name: "warn" }));
    fireEvent.click(screen.getByRole("button", { name: "warn" }));
    const l = lines();
    expect(l).toHaveLength(3);
    expect(l[0]).toContain("Tool info");
    expect(l[0]).toContain("Street route");
    expect(l[0]).toContain("Click on a street to add the next point.");
    expect(l[1]).toContain("Drag a point to move it.");
    expect(l[2]).toContain("Warning");
    expect(l[2]).toContain("×2");
  });

  it("shows only the kinds chosen in App settings", () => {
    render(page(true, "Click on a street.", ["warning", "error"]));
    expect(screen.getByText("No messages yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "warn" }));
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain("Click on a straight part.");
  });

  it("clears, and folds to its header", () => {
    render(page(true, "Click on a street."));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByText("No messages yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide messages" }));
    expect(screen.queryByRole("log")).toBeNull();
    expect(localStorage.getItem("mobsimlab.console.open")).toBe("0");
    fireEvent.click(screen.getByRole("button", { name: "Show messages" }));
    expect(screen.getByRole("log")).toBeTruthy();
  });

  it("follows what connected agents do, from the moment it opens", async () => {
    const asked: string[] = [];
    const answers = [
      { latest: "41", items: [] },
      {
        latest: "43",
        items: [
          {
            id: "42",
            action: "scenario_created",
            client: "Claude",
            tool: "create_scenario",
            name: "Tram T3",
          },
          { id: "43", action: "connected", client: "Cursor", tool: null, name: null },
        ],
      },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        asked.push(url);
        return new Response(JSON.stringify(answers.shift() ?? { latest: "43", items: [] }), { status: 200 });
      }),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(
      <MessageConsoleProvider on kinds={undefined} agents>
        <MessageConsole />
      </MessageConsoleProvider>,
    );
    await waitFor(() => expect(asked).toEqual(["/api/agents/activity"]));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    await waitFor(() => expect(lines()).toHaveLength(2));
    expect(asked[1]).toBe("/api/agents/activity?after=41");
    expect(lines()[0]).toContain("Claude created the scenario “Tram T3”.");
    expect(lines()[0]).toContain("AI agent");
    expect(lines()[1]).toContain("Cursor was connected to your account.");
  });

  it("stops asking when agents are off here", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 404 }));
    vi.stubGlobal("fetch", f);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(
      <MessageConsoleProvider on kinds={undefined} agents>
        <MessageConsole />
      </MessageConsoleProvider>,
    );
    await waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("shows a notice with its buttons while it holds, and nothing when the console is off", () => {
    const recalc = vi.fn();
    function Notice({ stale }: { stale: boolean }) {
      useConsoleNotice("results", "warning", "Results", stale ? "Results are out of date." : null, [
        { label: "Recalculate", run: recalc, primary: true },
      ]);
      return null;
    }
    const at = (on: boolean, stale: boolean, kinds?: MessageKind[]) => (
      <MessageConsoleProvider on={on} kinds={kinds} agents={false}>
        <Notice stale={stale} />
        <MessageConsole />
      </MessageConsoleProvider>
    );
    const { rerender } = render(at(true, true));
    expect(lines()[0]).toContain("Results are out of date.");
    fireEvent.click(screen.getByRole("button", { name: "Recalculate" }));
    expect(recalc).toHaveBeenCalledTimes(1);
    // Clear keeps a notice that still holds.
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(lines()).toHaveLength(1);
    // Once it no longer holds, its line stays as history without the button.
    rerender(at(true, false));
    expect(screen.queryByRole("button", { name: "Recalculate" })).toBeNull();
    expect(lines()).toHaveLength(1);
    // Warnings hidden in App settings, or the console off: nothing anywhere.
    rerender(at(true, true, ["error"]));
    expect(lines()).toEqual(["No messages yet."]);
    rerender(at(false, true));
    expect(screen.queryByTestId("message-console")).toBeNull();
  });

  it("changes a standing notice's line when its text changes, instead of adding a line each time", () => {
    function Notice({ tiles }: { tiles: number | null }) {
      useConsoleNotice(
        "live",
        "suggestion",
        "GIS",
        tiles === null ? null : `${tiles} map tiles were read live.`,
        [{ label: "Import map data", run: () => undefined }],
      );
      return null;
    }
    const at = (tiles: number | null) => (
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <Notice tiles={tiles} />
        <MessageConsole />
      </MessageConsoleProvider>
    );
    const { rerender } = render(at(1));
    rerender(at(2));
    rerender(at(3));
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain("3 map tiles were read live.");
    expect(screen.getByRole("button", { name: "Import map data" })).toBeTruthy();
    // Hidden and raised again later: a new line, the old one kept as history.
    rerender(at(null));
    rerender(at(5));
    expect(lines()).toHaveLength(2);
    expect(lines()[1]).toContain("5 map tiles were read live.");
  });
});
