import { afterEach, describe, expect, it, vi } from "vitest";
import { parseChange } from "../src/collab/live-changes";
import { LiveHub } from "../src/collab/live.hub";

describe("parseChange", () => {
  it("reads the database's announcement", () => {
    expect(parseChange('{"p":"a1","k":"runs"}')).toEqual({ projectId: "a1", kind: "runs" });
    expect(parseChange('{"p":"a1","k":"population"}')).toEqual({ projectId: "a1", kind: "population" });
    expect(parseChange('{"p":"a1","k":"results"}')).toEqual({ projectId: "a1", kind: "results" });
  });

  it("ignores what it does not know", () => {
    expect(parseChange(undefined)).toBeNull();
    expect(parseChange("not json")).toBeNull();
    expect(parseChange('{"p":"a1","k":"other"}')).toBeNull();
    expect(parseChange('{"k":"runs"}')).toBeNull();
  });
});

describe("LiveHub.changed", () => {
  afterEach(() => vi.useRealTimers());

  it("sends one ping per project and kind for a burst of changes", () => {
    vi.useFakeTimers();
    const sent: [string, string][] = [];
    const hub = new LiveHub();
    hub.server = {
      to: (room: string) => ({ emit: (event: string) => sent.push([room, event]) }),
    } as unknown as LiveHub["server"];
    for (let i = 0; i < 20; i++) hub.changed("p1", "runs");
    hub.changed("p1", "imports");
    hub.changed("p2", "runs");
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(300);
    expect(sent).toHaveLength(3);
    expect(sent.map(([, e]) => e).sort()).toEqual(["imports", "runs", "runs"]);
    hub.changed("p1", "runs");
    vi.advanceTimersByTime(300);
    expect(sent).toHaveLength(4);
  });
});
