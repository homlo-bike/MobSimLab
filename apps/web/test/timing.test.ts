import { afterEach, describe, expect, it, vi } from "vitest";
import { onWebLog, type WebLogEntry } from "../src/logging/logger";
import {
  recordTime,
  routeOf,
  SLOW_REQUEST_MS,
  takeTimeSummary,
  targetLabel,
  timeEngine,
  timeFetch,
  writeTimeSummary,
} from "../src/logging/timing";

function capture() {
  const lines: WebLogEntry[] = [];
  const stop = onWebLog((e) => lines.push(e));
  return { lines, stop };
}

afterEach(() => {
  vi.useRealTimers();
  takeTimeSummary();
});

describe("web timing (performance plan, Step 0)", () => {
  it("groups requests of one route, with IDs and numbers replaced", () => {
    expect(routeOf("/api/projects/d5c32096-ccea-49a6-b096-61fe907b1798/drawings/railway?x=1")).toBe(
      "/api/projects/:id/drawings/railway",
    );
    expect(routeOf("https://example.org/api/runs/42")).toBe("/api/runs/:id");
  });

  it("labels what was clicked by its test id, label or button text, never its contents otherwise", () => {
    document.body.innerHTML = `<button aria-label="Save"><span id="inner">x</span></button><input value="secret" />`;
    expect(targetLabel(document.querySelector("button"))).toBe('button "Save"');
    expect(targetLabel(document.querySelector("input"))).toBe("input");
    expect(targetLabel(null)).toBe("page");
  });

  it("times API requests, and writes slow ones with the server's request ID", async () => {
    const now = vi.spyOn(performance, "now");
    let t = 0;
    now.mockImplementation(() => t);
    const target = {
      fetch: vi.fn<typeof fetch>(async () => {
        t += SLOW_REQUEST_MS + 200;
        return new Response("{}", { status: 200, headers: { "X-Request-Id": "req-1" } });
      }),
    };
    timeFetch(target as unknown as Window);
    const { lines, stop } = capture();
    await target.fetch("/api/projects/d5c32096-ccea-49a6-b096-61fe907b1798/drawings/railway", {
      method: "PUT",
    });
    await target.fetch("/assets/x.js");
    stop();
    now.mockRestore();
    const warn = lines.filter((l) => l.level === "warn");
    expect(warn).toHaveLength(1);
    expect(warn[0]!.context).toMatchObject({
      serverRequestId: "req-1",
      path: "/api/projects/:id/drawings/railway",
    });
    const { times } = takeTimeSummary();
    expect(times).toEqual([
      expect.objectContaining({ key: "PUT /api/projects/:id/drawings/railway", count: 1, slow: 1 }),
    ]);
  });

  it("times engine calls, failed ones too, and passes on their answer", async () => {
    await expect(timeEngine("rail", "build", Promise.resolve(7))).resolves.toBe(7);
    await expect(timeEngine("rail", "build", Promise.reject(new Error("no")))).rejects.toThrow("no");
    await Promise.resolve();
    expect(takeTimeSummary().times[0]).toMatchObject({ key: "engine rail.build", count: 2 });
  });

  it("sends one summary a minute, and none when nothing was timed", () => {
    const { lines, stop } = capture();
    writeTimeSummary();
    expect(lines).toHaveLength(0);
    for (const ms of [10, 20, 300]) recordTime("input click", ms, ms >= 200);
    writeTimeSummary();
    stop();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: "info", module: "timing" });
    expect(lines[0]!.context).toMatchObject({
      times: [{ key: "input click", count: 3, slow: 1, maxMs: 300 }],
    });
  });
});
