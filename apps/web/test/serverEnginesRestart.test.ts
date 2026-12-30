import { afterEach, expect, it, vi } from "vitest";
import type { AwayMessage } from "../src/shell/awayCalls";

/** The workers started, newest last. */
const started: FakeWorker[] = [];

/** A worker that breaks on the method "break" and answers every other. */
class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  terminated = false;
  constructor() {
    started.push(this);
  }
  postMessage(m: AwayMessage) {
    void Promise.resolve().then(() => {
      if (m.method === "break") this.onerror?.({ message: "the module broke" });
      else this.onmessage?.({ data: { id: m.id, out: `${started.indexOf(this)}` } });
    });
  }
  terminate() {
    this.terminated = true;
  }
}

afterEach(() => vi.unstubAllGlobals());

it("starts a fresh worker for the next call after one broke, and ends the broken one", async () => {
  vi.stubGlobal("Worker", FakeWorker);
  const { serverCall } = await import("../src/shell/serverEngines");
  expect(await serverCall("fine")).toBe("0");
  await expect(serverCall("break")).rejects.toThrow("the module broke");
  expect(started[0]?.terminated).toBe(true);
  expect(await serverCall("fine")).toBe("1");
  expect(started).toHaveLength(2);
});
