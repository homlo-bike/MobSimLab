import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DrawingSaveError,
  loadDrawings,
  LOAD_TIMEOUT_MS,
  saveDrawing,
  saveTimeoutMs,
} from "../src/projects/drawings";

/** Requests that never answer until their signal aborts, as on a connection that died while the computer slept. */
const silent = () =>
  vi.fn(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((_, fail) =>
        init?.signal?.addEventListener("abort", () => fail(init.signal?.reason as Error)),
      ),
  );

describe("requests the server never answers (code review 30 Dec, M3)", () => {
  const timeout = AbortSignal.timeout;
  beforeEach(() => {
    vi.useFakeTimers();
    // The timeout on this test's (fake) clock.
    Object.defineProperty(AbortSignal, "timeout", { configurable: true, value: undefined });
  });
  afterEach(() => {
    Object.defineProperty(AbortSignal, "timeout", { configurable: true, value: timeout });
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("gives up on a save after a minute, as one to try again", async () => {
    vi.stubGlobal("fetch", silent());
    const failed = vi.fn();
    void saveDrawing("t", "p1", "railway", { stations: [] }, 1).catch(failed);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(failed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(failed.mock.calls[0]?.[0]).toBeInstanceOf(DrawingSaveError);
    expect((failed.mock.calls[0]?.[0] as DrawingSaveError).retry).toBe(true);
  });

  it("gives a large drawing longer, so a slow connection can still save it", () => {
    expect(saveTimeoutMs(8 * 1024 * 1024)).toBeGreaterThan(5 * 60_000);
  });

  it("tries again after an answer cut short, but not after a refusal", async () => {
    const cut = { ok: true, status: 200, json: () => Promise.reject(new TypeError("network error")) };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => cut),
    );
    await expect(saveDrawing("t", "p1", "railway", {}, 1)).rejects.toMatchObject({ retry: true });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ message: "no" }, { status: 400 })),
    );
    await expect(saveDrawing("t", "p1", "railway", {}, 1)).rejects.toMatchObject({ retry: false });
  });

  it("gives up on opening a project, so the page can offer to try again", async () => {
    vi.stubGlobal("fetch", silent());
    const failed = expect(loadDrawings("p1")).rejects.toThrow("no connection to the server");
    await vi.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS);
    await failed;
  });
});
