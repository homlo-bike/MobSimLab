import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What the page sent the server, as [event, body]. */
let sent: [string, { id: string; worker?: string }][] = [];
let handlers: Record<string, (m: unknown) => void> = {};

vi.mock("socket.io-client", () => ({
  io: () => ({
    on: (ev: string, fn: (m: unknown) => void) => {
      handlers[ev] = fn;
    },
    emit: (ev: string, body: { id: string; worker?: string }) => {
      sent.push([ev, body]);
    },
  }),
}));

const opens = () => sent.filter(([ev]) => ev === "open").map(([, b]) => b.id);

describe("engines on the server: at most 8 for one page", () => {
  beforeEach(() => {
    sent = [];
    handlers = {};
    vi.resetModules();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("holds a ninth engine and its messages until one of the eight ends", async () => {
    const { ServerWorker, MAX_PAGE_ENGINES } = await import("../src/shell/serverWorker");
    const first = Array.from({ length: MAX_PAGE_ENGINES }, () => new ServerWorker("rail-build"));
    const ninth = new ServerWorker("rail-publish");
    const onerror = vi.fn();
    ninth.onerror = onerror;
    ninth.postMessage({ a: 1 });
    expect(opens()).toHaveLength(MAX_PAGE_ENGINES);
    expect(sent.filter(([ev]) => ev === "msg")).toHaveLength(0);

    first[0]?.terminate();
    expect(opens()).toHaveLength(MAX_PAGE_ENGINES + 1);
    const ninthId = opens().at(-1);
    // The engine's thread is asked for before the message it was posted.
    const k = sent.findIndex(([ev, b]) => ev === "open" && b.id === ninthId);
    expect(sent[k + 1]?.[0]).toBe("msg");
    expect(sent[k + 1]?.[1].id).toBe(ninthId);
    expect(onerror).not.toHaveBeenCalled();
  });

  it("starts a waiting engine when one of the eight fails, and never opens one that was ended while waiting", async () => {
    const { ServerWorker, MAX_PAGE_ENGINES } = await import("../src/shell/serverWorker");
    const first = Array.from({ length: MAX_PAGE_ENGINES }, () => new ServerWorker("noise"));
    const gone = new ServerWorker("walk");
    const next = new ServerWorker("lanes");
    gone.terminate();
    expect(sent.filter(([ev]) => ev === "close")).toHaveLength(0);
    handlers.fail?.({ id: opens()[0], message: "idle" });
    expect(sent.filter(([ev, b]) => ev === "open" && b.worker === "walk")).toHaveLength(0);
    expect(sent.filter(([ev, b]) => ev === "open" && b.worker === "lanes")).toHaveLength(1);
    expect(first).toHaveLength(MAX_PAGE_ENGINES);
    void next;
  });

  it("fails an engine that waited too long, as the server would have refused it", async () => {
    const { ServerWorker, MAX_PAGE_ENGINES, SLOT_WAIT_MS } = await import("../src/shell/serverWorker");
    for (let i = 0; i < MAX_PAGE_ENGINES; i++) new ServerWorker("engines");
    const late = new ServerWorker("capacity");
    const onerror = vi.fn();
    late.onerror = onerror;
    vi.advanceTimersByTime(SLOT_WAIT_MS);
    expect(onerror).toHaveBeenCalledWith({
      message: `at most ${MAX_PAGE_ENGINES} calculations can run at once for one page`,
    });
    expect(opens()).toHaveLength(MAX_PAGE_ENGINES);
  });
});
