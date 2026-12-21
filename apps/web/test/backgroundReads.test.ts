/**
 * The page's own reads (polls of the comment bell, the agents chat, runs and imports) do not keep a tab that
 * nobody uses signed in: once the person has not touched the page for IDLE_AFTER_MS, reads carry the background
 * header, and the server leaves the session's idle timeout where it is (code review 2026-12-21, M1).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

describe("reads while the person is away", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("are marked as background, until the person uses the page again", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-21T08:00:00Z"));
    const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const { get, IDLE_AFTER_MS } = await import("../src/session/api");
    const headers = () => (fetch.mock.calls.at(-1) as unknown as [string, RequestInit])[1].headers;

    await get("/api/comments/new");
    expect(headers()).toBeUndefined();
    vi.setSystemTime(Date.now() + IDLE_AFTER_MS);
    await get("/api/comments/new");
    expect(headers()).toEqual({ "X-MSL-Background": "1" });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    await get("/api/comments/new");
    expect(headers()).toBeUndefined();
  });
});
