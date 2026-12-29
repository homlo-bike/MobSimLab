import { afterEach, describe, expect, it, vi } from "vitest";

let finishBuild: () => void = () => {};
const dispose = vi.fn();
vi.mock("../src/features/railways/engine", async (load) => ({
  ...(await load<typeof import("../src/features/railways/engine")>()),
  loadRailEngineAway: async () => ({ dispose }),
}));
vi.mock("../src/features/railways/terrainTiles", async (load) => ({
  ...(await load<typeof import("../src/features/railways/terrainTiles")>()),
  // The build waits for its heights until the test lets it finish (answers kept from an earlier build).
  buildWithTerrainAway: () =>
    new Promise(
      (resolve) => (finishBuild = () => resolve({ view: { counts: { errors: 0 } }, failed: null })),
    ),
}));

const { withBuiltAway } = await import("../src/features/railways/railAway");
const { cancelCalculations, forgetCalcProgress } = await import("../src/projects/calcProgress");
const { isCancelled } = await import("../src/projects/cancelled");

afterEach(() => {
  forgetCalcProgress();
  dispose.mockReset();
});

const RAILWAY = { origin: [0, 0], stations: [], tracks: [{ id: 1 }], switches: [], lines: [] } as never;

describe("a railway built away from the page", () => {
  it("stops when the calculation is cancelled while the heights load, even if the build then finishes", async () => {
    const work = vi.fn(async () => "planned");
    const done = withBuiltAway(RAILWAY, async () => [], work);
    await new Promise((r) => setTimeout(r, 0));
    cancelCalculations();
    finishBuild();
    const err = await done.catch((e: unknown) => e);
    expect(isCancelled(err)).toBe(true);
    expect(work).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalled();
  });

  it("goes on with the work when nothing was cancelled", async () => {
    const work = vi.fn(async () => "planned");
    const done = withBuiltAway(
      { ...(RAILWAY as object), lines: [{ id: "x" }] } as never,
      async () => [],
      work,
    );
    await new Promise((r) => setTimeout(r, 0));
    finishBuild();
    await expect(done).resolves.toBe("planned");
  });
});
