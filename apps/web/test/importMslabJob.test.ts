import { afterEach, describe, expect, it, vi } from "vitest";
import { projectsApi } from "../src/projects/api";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("opening a .mslab file", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("waits for the server to finish opening the file, past a dropped request", async () => {
    // Webtop, 10 Dec: an 18.9 MB file took 5 min; the proxy answered 504 after 90 s.
    vi.useFakeTimers();
    const project = { id: "p2", name: "Syria N1 copy 2 (2)" };
    const answers = [
      json(202, { job: "j1" }),
      json(200, { state: "running", seconds: 3 }),
      json(504, { message: "Gateway Time-out" }),
      json(200, { state: "done", project, skipped: ["x"], queued: [] }),
    ];
    const calls: { url: string; prefer?: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/import/limits")) return json(404, {});
        calls.push({ url, prefer: (init?.headers as Record<string, string> | undefined)?.Prefer });
        return answers.shift()!;
      }),
    );
    const opening = projectsApi("csrf").importMslab(new Blob(["zip"]));
    await vi.runAllTimersAsync();
    const r = await opening;
    expect(r.project).toEqual(project);
    expect(r.skipped).toEqual(["x"]);
    expect(calls[0]).toEqual({ url: "/api/projects/import", prefer: "respond-async" });
    expect(calls.slice(1).map((c) => c.url)).toEqual(Array(3).fill("/api/projects/import/jobs/j1"));
  });

  it("gives the server's reason when the file cannot be opened", async () => {
    vi.useFakeTimers();
    const answers = [
      json(202, { job: "j2" }),
      json(200, {
        state: "failed",
        statusCode: 400,
        message: "This file cannot be opened: the file is not a ZIP file",
      }),
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => (url.endsWith("/import/limits") ? json(404, {}) : answers.shift()!)),
    );
    const opening = projectsApi("csrf").importMslab(new Blob(["zip"]));
    const seen = expect(opening).rejects.toThrow("This file cannot be opened: the file is not a ZIP file");
    await vi.runAllTimersAsync();
    await seen;
  });
});
