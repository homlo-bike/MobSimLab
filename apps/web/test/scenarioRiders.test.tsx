import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Simulation } from "../src/features/sim-lab/api";
import { useScenarioRiders } from "../src/workspace/useScenarioRiders";

const full = (id: string, tag: string, finishedAt: string) =>
  ({
    id,
    kind: "simulation",
    status: "done",
    finishedAt,
    tag: { id: tag, name: tag },
    simulation: { scope: { kind: "full" }, checks: { ridership: true } },
  }) as unknown as Simulation;
const RIDERS = { transit: { lines: [], stops: {} }, zones: [], totals: { trips: 1, by_mode: {} } };

describe("the riders of the scenario shown", () => {
  it("reads the scenario's newest simulation with riders, and switches with the scenario", async () => {
    const list = [full("a1", "a", "2026-12-01T00:00:00Z"), full("b1", "b", "2026-12-02T00:00:00Z")];
    const api = { part: async <T,>(id: string) => ({ ...RIDERS, id }) as T };
    const h = renderHook(({ scenario }) => useScenarioRiders(list, scenario, api), {
      initialProps: { scenario: "a" },
    });
    expect(h.result.current.reading).toBe(true);
    await waitFor(() => expect(h.result.current.riders?.id).toBe("a1"));
    h.rerender({ scenario: "b" });
    // The other scenario's riders are dropped at once, while the new ones download.
    expect(h.result.current.riders).toBeNull();
    await waitFor(() => expect(h.result.current.riders?.id).toBe("b1"));
  });

  it("ends reading with no riders when the scenario's simulations saved none", async () => {
    const list = [full("a1", "a", "2026-12-01T00:00:00Z")];
    const api = { part: async () => Promise.reject(new Error("404")) };
    const h = renderHook(() => useScenarioRiders(list, "a", api));
    await waitFor(() => expect(h.result.current.reading).toBe(false));
    expect(h.result.current.riders).toBeNull();
  });

  it("reads the simulation chosen as the source first, and says it is not the newest", async () => {
    const list = [full("a2", "a", "2026-12-02T00:00:00Z"), full("a1", "a", "2026-12-01T00:00:00Z")];
    const api = { part: async <T,>(id: string) => ({ ...RIDERS, id }) as T };
    const h = renderHook(({ source }) => useScenarioRiders(list, "a", api, source), {
      initialProps: { source: "a1" as string | undefined },
    });
    await waitFor(() => expect(h.result.current.riders?.id).toBe("a1"));
    expect(h.result.current.chosen).toBe(true);
    h.rerender({ source: undefined });
    await waitFor(() => expect(h.result.current.riders?.id).toBe("a2"));
    expect(h.result.current.chosen).toBe(false);
  });

  it("does not call an older simulation chosen when it is read because the newest saved no riders", async () => {
    const list = [full("a2", "a", "2026-12-02T00:00:00Z"), full("a1", "a", "2026-12-01T00:00:00Z")];
    const api = {
      part: async <T,>(id: string) =>
        id === "a2" ? Promise.reject(new Error("404")) : ({ ...RIDERS, id } as T),
    };
    const h = renderHook(() => useScenarioRiders(list, "a", api));
    await waitFor(() => expect(h.result.current.riders?.id).toBe("a1"));
    expect(h.result.current.chosen).toBe(false);
  });

  it("has nothing to read for a scenario without simulations, or without a server", async () => {
    const h = renderHook(() => useScenarioRiders([], "a", null));
    await waitFor(() => expect(h.result.current.reading).toBe(false));
    expect(h.result.current.riders).toBeNull();
  });
});
