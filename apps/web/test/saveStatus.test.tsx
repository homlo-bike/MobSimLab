import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LINK_GRACE_MS, useDeviceOnline, useLive } from "../src/collab/live";
import { type Drawing, type DrawingKind, DrawingSaveError } from "../src/projects/drawings";
import { memoryDrafts } from "../src/workspace/localDraft";
import { SaveStatus, savedWhen, saveShown, seenLink } from "../src/workspace/SaveStatus";
import { type Drawings, useDrawings } from "../src/workspace/useDrawings";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("what the save symbol shows", () => {
  it("puts what needs the person first, then the device, then the server", () => {
    expect(saveShown("conflict", "down", false)).toBe("conflict");
    expect(saveShown("failed", "down", false)).toBe("failed");
    expect(saveShown("saved", "down", false)).toBe("deviceOffline");
    expect(saveShown("offline", "down", true)).toBe("noServer");
    expect(saveShown("saving", "reconnecting", true)).toBe("reconnecting");
    expect(saveShown("offline", "up", true)).toBe("retrying");
    expect(saveShown("saving", "up", true)).toBe("saving");
    expect(saveShown("saved", "up", true)).toBe("saved");
    // Still opening, or refused by the server: not a lost connection.
    expect(saveShown("saved", "connecting", true)).toBe("saved");
  });

  it("does not call the server gone while it answers saves", () => {
    // Down since 1000; the server answered a save at 2000 (a proxy that stops only the live connection).
    expect(seenLink("down", 1000, 2000)).toBe("up");
    expect(seenLink("reconnecting", 1000, 2000)).toBe("up");
    // The last answer came before the drop.
    expect(seenLink("down", 1000, 500)).toBe("down");
    expect(seenLink("up", null, 0)).toBe("up");
  });

  it("says a save of today by its time and an older one with its date", () => {
    const now = new Date(2026, 11, 20, 23, 30);
    expect(savedWhen(new Date(2026, 11, 20, 23, 5).toISOString(), "en-GB", now)).toBe("23:05");
    expect(savedWhen(new Date(2026, 11, 18, 9, 0).toISOString(), "en-GB", now)).toMatch(
      /18\/12\/2026.*09:00/,
    );
  });
});

/** A socket the test drives: `fire` runs what the hook listens to; `join` is answered as `joined` says. */
function fakeSocket(joined = true) {
  const handlers: Record<string, (...a: unknown[]) => void> = {};
  const socket = {
    connected: false,
    on: (e: string, f: (...a: unknown[]) => void) => (handlers[e] = f),
    emit: vi.fn((event: string, _id: unknown, ack?: (r: unknown) => void) => {
      if (event === "join")
        ack?.(joined ? { ok: true, me: "s1", peers: [] } : { ok: false, error: "no access" });
    }),
    removeAllListeners: vi.fn(),
    disconnect: vi.fn(),
  };
  const fire = (e: string) => {
    socket.connected = e === "connect";
    handlers[e]?.();
  };
  return { connect: () => socket as never, fire };
}

describe("the live connection's state", () => {
  it("is up once joined, coming back after a drop, and lost when not back in time", () => {
    vi.useFakeTimers();
    const s = fakeSocket();
    const h = renderHook(() => useLive("p1", true, () => {}, s.connect));
    expect(h.result.current.link).toBe("connecting");
    act(() => s.fire("connect"));
    expect(h.result.current.link).toBe("up");
    expect(h.result.current.downSince).toBeNull();
    act(() => s.fire("disconnect"));
    expect(h.result.current.link).toBe("reconnecting");
    expect(h.result.current.downSince).toBe(Date.now());
    act(() => vi.advanceTimersByTime(LINK_GRACE_MS - 1));
    expect(h.result.current.link).toBe("reconnecting");
    act(() => vi.advanceTimersByTime(1));
    expect(h.result.current.link).toBe("down");
    act(() => s.fire("connect"));
    expect(h.result.current.link).toBe("up");
  });

  it("counts as lost when it never comes up, but not when the server refuses to join", () => {
    vi.useFakeTimers();
    const never = fakeSocket();
    const a = renderHook(() => useLive("p1", true, () => {}, never.connect));
    act(() => vi.advanceTimersByTime(LINK_GRACE_MS));
    expect(a.result.current.link).toBe("down");

    const refused = fakeSocket(false);
    const b = renderHook(() => useLive("p1", true, () => {}, refused.connect));
    act(() => refused.fire("connect"));
    act(() => vi.advanceTimersByTime(LINK_GRACE_MS * 2));
    expect(b.result.current.link).toBe("connecting");
  });
});

describe("the device's network", () => {
  it("follows the browser's online and offline events", () => {
    const h = renderHook(() => useDeviceOnline());
    expect(h.result.current).toBe(true);
    act(() => void window.dispatchEvent(new Event("offline")));
    expect(h.result.current).toBe(false);
    act(() => void window.dispatchEvent(new Event("online")));
    expect(h.result.current).toBe(true);
  });
});

const drawing = (kind: DrawingKind, doc: unknown, version: number, updatedAt: string): Drawing => ({
  kind,
  schemaVersion: 1,
  doc,
  version,
  updatedAt,
  updatedBy: null,
});

describe("the drawings' save state for the symbol", () => {
  it("counts the drawings waiting, knows the last save, and sends them at once when asked", async () => {
    let up = false;
    const api = {
      drawings: vi.fn(async () => ({
        railway: drawing("railway", { stations: [] }, 1, "2026-12-20T20:00:00Z"),
      })),
      saveDrawing: vi.fn(async (_p: string, kind: DrawingKind, doc: unknown) => {
        if (!up) throw new DrawingSaveError("no connection to the server", true);
        return drawing(kind, doc, 2, "2026-12-20T22:05:00Z");
      }),
    };
    const h = renderHook(() => useDrawings(api, "p1", true, memoryDrafts()));
    await waitFor(() => expect(h.result.current.loaded).toBe(true));
    expect(h.result.current.savedAt).toBe("2026-12-20T20:00:00Z");
    expect(h.result.current.pending).toBe(0);

    vi.useFakeTimers();
    act(() => h.result.current.set("railway", { stations: [1] }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(h.result.current.status).toBe("offline");
    expect(h.result.current.pending).toBe(1);

    // The connection is back: the save goes now, not when its wait of 2 s ends.
    up = true;
    const calls = api.saveDrawing.mock.calls.length;
    await act(async () => h.result.current.resume());
    expect(api.saveDrawing.mock.calls.length).toBe(calls + 1);
    expect(h.result.current.status).toBe("saved");
    expect(h.result.current.pending).toBe(0);
    expect(h.result.current.savedAt).toBe("2026-12-20T22:05:00Z");
  });
});

/** Drawings as the symbol reads them. */
function fakeDrawings(over: Partial<Drawings> = {}): Drawings {
  return {
    status: "saved",
    pending: 0,
    savedAt: null,
    okAt: 0,
    error: null,
    clash: null,
    restored: 0,
    keepMine: vi.fn(),
    takeTheirs: vi.fn(),
    resume: vi.fn(),
    discarded: [],
    keptOnDevice: true,
    bringBack: vi.fn(),
    canBringBack: () => true,
    ...over,
  } as unknown as Drawings;
}

describe("the save symbol", () => {
  it("shows a red cross when the server is gone, with the changes kept here and a way to send them", () => {
    const drawings = fakeDrawings({ status: "offline", pending: 2 });
    render(
      <SaveStatus drawings={drawings} link="down" downSince={1} online onRetry={() => {}} pulse={null} />,
    );
    const button = screen.getByRole("button", { name: "No connection" });
    expect(button.dataset.saveStatus).toBe("noServer");
    expect(button.className).toContain("text-red-600");
    expect(screen.getByRole("status").textContent).toBe(
      "No connection · 2 drawings are kept on this device until they are saved.",
    );
    fireEvent.click(button);
    expect(screen.getByTestId("save-connection").textContent).toBe("No connection to the server.");
    expect(screen.getByTestId("save-changes").textContent).toContain("Not saved yet · trying again");
    fireEvent.click(screen.getByRole("menuitem", { name: "Try again" }));
    expect(drawings.resume).toHaveBeenCalled();
    expect(screen.queryByTestId("save-details")).toBeNull();
  });

  it("stays green while saves go through although the live connection is down", () => {
    const drawings = fakeDrawings({ okAt: 5000 });
    render(
      <SaveStatus drawings={drawings} link="down" downSince={1000} online onRetry={() => {}} pulse={null} />,
    );
    expect(screen.getByRole("button", { name: "Saved" }).dataset.saveStatus).toBe("saved");
  });

  it("offers no Try again for changes that are only on their way", () => {
    const drawings = fakeDrawings({ status: "saving", pending: 1 });
    render(
      <SaveStatus
        drawings={drawings}
        link="reconnecting"
        downSince={1}
        online
        onRetry={() => {}}
        pulse={null}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Reconnecting…" }));
    expect(screen.queryByRole("menuitem", { name: "Try again" })).toBeNull();
  });

  it("says when the device itself is offline", () => {
    render(
      <SaveStatus
        drawings={fakeDrawings()}
        link="up"
        downSince={null}
        online={false}
        onRetry={() => {}}
        pulse={null}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Device offline" }));
    expect(screen.getByTestId("save-connection").textContent).toBe("This device is offline.");
    // Nothing waits to be saved: nothing to send again.
    expect(screen.queryByRole("menuitem", { name: "Try again" })).toBeNull();
  });

  it("spins while the connection comes back, and says when the project was saved once it is up", () => {
    const { rerender } = render(
      <SaveStatus
        drawings={fakeDrawings()}
        link="reconnecting"
        downSince={1}
        online
        onRetry={() => {}}
        pulse={null}
      />,
    );
    expect(screen.getByRole("button", { name: "Reconnecting…" }).innerHTML).toContain("animate-spin");
    const savedAt = new Date().toISOString();
    rerender(
      <SaveStatus
        drawings={fakeDrawings({ savedAt })}
        link="up"
        downSince={1}
        online
        onRetry={() => {}}
        pulse={null}
      />,
    );
    const button = screen.getByRole("button", { name: /^Saved at / });
    expect(button.className).toContain("text-green-600");
    fireEvent.click(button);
    expect(screen.getByTestId("save-connection").textContent).toBe("Connected");
  });

  it("offers the choice of a clash in its details", () => {
    const drawings = fakeDrawings({
      status: "conflict",
      clash: { kind: "railway", by: "Ana Kovač", at: null },
    });
    render(<SaveStatus drawings={drawings} link="up" downSince={1} online onRetry={() => {}} pulse={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Save conflict" }));
    expect(screen.getByTestId("save-details").textContent).toContain(
      "Ana Kovač saved the railway while you were changing it.",
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Use theirs" }));
    expect(drawings.takeTheirs).toHaveBeenCalled();
  });

  it("says when the device could not keep the changes, so the page is not closed", () => {
    const drawings = fakeDrawings({ status: "offline", pending: 1, keptOnDevice: false });
    render(
      <SaveStatus drawings={drawings} link="down" downSince={1} online onRetry={() => {}} pulse={null} />,
    );
    expect(screen.getByRole("status").textContent).toBe(
      "No connection · 1 drawing is not kept on this device: keep this page open until it is saved.",
    );
  });

  it("offers to bring back changes dropped with Use theirs", () => {
    const at = new Date(2026, 11, 22, 9, 15).getTime();
    const dropped = { kind: "railway" as const, doc: {}, at };
    const drawings = fakeDrawings({ discarded: [dropped] });
    render(
      <SaveStatus drawings={drawings} link="up" downSince={null} online onRetry={() => {}} pulse={null} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Saved" }));
    const back = screen.getByRole("menuitem", { name: /^Bring back: railway \(/ });
    fireEvent.click(back);
    expect(drawings.bringBack).toHaveBeenCalledWith(dropped);
    expect(screen.queryByTestId("save-details")).toBeNull();
  });

  it("does not offer to bring back dropped changes while their drawing has a clash", () => {
    const dropped = { kind: "railway" as const, doc: {}, at: Date.now() };
    const drawings = fakeDrawings({ discarded: [dropped], canBringBack: () => false });
    render(
      <SaveStatus drawings={drawings} link="up" downSince={null} online onRetry={() => {}} pulse={null} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Saved" }));
    expect(screen.getByRole("menuitem", { name: /^Bring back: railway \(/ })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("sends a refused save again from its details", () => {
    const onRetry = vi.fn();
    const drawings = fakeDrawings({ status: "failed", error: "session expired", pending: 1 });
    render(<SaveStatus drawings={drawings} link="up" downSince={1} online onRetry={onRetry} pulse={null} />);
    expect(screen.getByRole("status").textContent).toContain("Not saved: session expired");
    fireEvent.click(screen.getByRole("button", { name: "Not saved" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalled();
    expect(drawings.resume).not.toHaveBeenCalled();
  });
});
