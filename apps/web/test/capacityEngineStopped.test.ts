import { describe, expect, it, vi } from "vitest";

/** A stand-in for the server's capacity engine: answers every call, and stops when told. */
const fake = {
  onmessage: null as ((e: MessageEvent) => void) | null,
  onerror: null as ((e: ErrorEvent) => void) | null,
  answer: true,
  postMessage(data: { id: number }) {
    if (this.answer)
      queueMicrotask(() => this.onmessage?.({ data: { id: data.id, ok: true, value: [] } } as MessageEvent));
  },
  terminate() {},
};
vi.mock("../src/shell/serverWorker", () => ({ startEngine: () => fake }));

const { loadWorkerEngine } = await import("../src/features/capacity/engine");

describe("capacity engine on the server", () => {
  it("fails a call at once after the engine stopped, instead of waiting for ever", async () => {
    // Webtop retest, 10 Dec: after the server restarted, the replay stayed at "Loading the replay…".
    const e = await loadWorkerEngine({ topology: "{}", lines: "[]" });
    expect(await e.lines()).toEqual([]);
    expect(e.stopped?.()).toBe(false);
    fake.answer = false;
    const pending = e.replay({}, 10);
    fake.onerror?.({ message: "the connection to the server was lost" } as ErrorEvent);
    await expect(pending).rejects.toThrow("the connection to the server was lost");
    expect(e.stopped?.()).toBe(true);
    await expect(e.replay({}, 10)).rejects.toThrow("the connection to the server was lost");
  });
});
