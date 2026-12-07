import { describe, expect, it } from "vitest";
import { computeLimits, memoryBytes } from "../src/compute/compute.limits";

const GB = 1024 ** 3;

describe("how many engines the server runs at once", () => {
  it("fits the engines' heaps in a container's memory (the Webtop's 8 GB: B108)", () => {
    const l = computeLimits(8 * GB, {});
    expect(l.slots).toBe(3);
    expect(l.slots * l.heapMb).toBeLessThanOrEqual(8 * 1024 - 1536);
  });

  it("runs one engine on a small server, and as many as asked for", () => {
    expect(computeLimits(2 * GB, {}).slots).toBe(1);
    const asked = computeLimits(8 * GB, { MOBSIMLAB_COMPUTE_THREADS: "2" });
    expect(asked.slots).toBe(2);
    expect(asked.heapMb).toBeLessThanOrEqual(4096);
    expect(computeLimits(8 * GB, { MOBSIMLAB_COMPUTE_THREADS: "zero" }).slots).toBe(3);
  });

  it("reads a container's memory limit, and the machine's without one", () => {
    expect(memoryBytes(() => String(8 * GB))).toBe(
      Math.min(
        8 * GB,
        memoryBytes(() => "max"),
      ),
    );
    expect(memoryBytes(() => "max")).toBeGreaterThan(0);
  });
});
