/** The server's replay engine answers the page's messages (capacity/replay.worker.ts). */
import { describe, expect, it, vi } from "vitest";
import { STREET_RUN_DEFAULTS } from "../src/features/capacity/streetRun";

describe("replay engine", () => {
  it("answers a replay call, and an unknown call with an error", async () => {
    const posted: unknown[] = [];
    const spy = vi.spyOn(self, "postMessage").mockImplementation((m: unknown) => void posted.push(m));
    try {
      await import("../src/features/capacity/replay.worker");
      const handler = self.onmessage as (e: MessageEvent) => Promise<void>;
      const input = {
        rail: null,
        streetParams: { ...STREET_RUN_DEFAULTS, from_s: 7 * 3600, to_s: 8 * 3600 },
        streets: [],
      };
      await handler({ data: { id: 4, op: "replay", input } } as MessageEvent);
      expect(posted[0]).toEqual({ id: 4, ok: true, value: { replay: null, problems: [], stopped: null } });
      await handler({ data: { id: 5, op: "run" } } as MessageEvent);
      expect(posted[1]).toMatchObject({ id: 5, ok: false, error: "unknown operation run" });
    } finally {
      spy.mockRestore();
    }
  });
});

describe("street lines on the replay engine", () => {
  it("runs the street lines together and answers with their results", async () => {
    const posted: unknown[] = [];
    const spy = vi.spyOn(self, "postMessage").mockImplementation((m: unknown) => void posted.push(m));
    try {
      await import("../src/features/capacity/replay.worker");
      const handler = self.onmessage as (e: MessageEvent) => Promise<void>;
      const params = { ...STREET_RUN_DEFAULTS, from_s: 7 * 3600, to_s: 8 * 3600 };
      await handler({ data: { id: 1, op: "streets", streets: [], params } } as MessageEvent);
      expect(posted[0]).toMatchObject({ id: 1, ok: true, value: { lines: [], stops: [] } });
    } finally {
      spy.mockRestore();
    }
  });
});
