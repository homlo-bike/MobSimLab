import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hashText, inputKey, stableJson } from "../src/projects/inputKey";
import {
  type ResultsApi,
  resultFromJson,
  resultToJson,
  useLiveResult,
  useSavedResult,
} from "../src/projects/results";
import { SavedResultNotice } from "../src/projects/SavedResultNotice";
import { factKeyOf } from "../src/static/shim";
import { consoleText, withConsole } from "./console";

afterEach(cleanup);

/** The live connection's `results` pings and whether it is up, driven by the tests (collab/live.ts). */
const pings = vi.hoisted(() => ({ n: 0, up: true, listeners: new Set<() => void>() }));
vi.mock("../src/collab/live", async (orig) => {
  const react = await import("react");
  return {
    ...(await orig<object>()),
    useLiveChange: () => {
      const [, redraw] = react.useReducer((x: number) => x + 1, 0);
      react.useEffect(() => {
        pings.listeners.add(redraw);
        return () => void pings.listeners.delete(redraw);
      }, []);
      return { pings: pings.n, up: pings.up };
    },
  };
});
function ping(change: Partial<{ up: boolean }> = {}) {
  if (change.up === undefined) pings.n++;
  else pings.up = change.up;
  for (const l of pings.listeners) l();
}

/** A project's saved results in memory. */
function memoryResults(start: Record<string, { value: unknown; inputs: string }> = {}) {
  const store = new Map(
    Object.entries(start).map(([k, v]) => [k, { ...v, computedAt: null as string | null }]),
  );
  const api: ResultsApi = {
    load: vi.fn(async (kind) => (store.get(kind) as never) ?? null),
    save: vi.fn(async (kind, value, inputs) => {
      store.set(kind, { value, inputs, computedAt: "2026-11-18T17:00:00.000Z" });
      return "2026-11-18T17:00:00.000Z";
    }),
  };
  return { api, store };
}

describe("input fingerprints", () => {
  it("are the same whatever the order of the keys, and differ when a value does", () => {
    expect(stableJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
    expect(inputKey({ b: 1, a: [1, 2] })).toBe(inputKey({ a: [1, 2], b: 1 }));
    expect(inputKey({ a: [1, 2] })).not.toBe(inputKey({ a: [2, 1] }));
    expect(hashText("x")).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("saved result format", () => {
  it("keeps typed arrays and maps through JSON", () => {
    const value = {
      f32: new Float32Array([1.5, Number.NaN]),
      f64: new Float64Array([2.25]),
      u8: new Uint8Array([1, 2, 3]),
      byScenario: new Map([["all", [{ jobs: 3 }]]]),
    };
    const back = resultFromJson<typeof value>(resultToJson(value))!;
    expect(back.f32).toBeInstanceOf(Float32Array);
    expect(back.f32[0]).toBe(1.5);
    expect(Number.isNaN(back.f32[1])).toBe(true);
    expect([...back.f64]).toEqual([2.25]);
    expect([...back.u8]).toEqual([1, 2, 3]);
    expect(back.byScenario.get("all")).toEqual([{ jobs: 3 }]);
    expect(resultFromJson(JSON.stringify({ version: 99, value: 1 }))).toBeUndefined();
  });
});

describe("saved results someone else changed", () => {
  it("reads one worked out from this page's inputs, and leaves others alone", async () => {
    const { api, store } = memoryResults({ noise: { value: { a: 1 }, inputs: "k1" } });
    api.list = vi.fn(async () => [...store].map(([kind, v]) => ({ kind, inputs: v.inputs })));
    const { result, rerender } = renderHook(
      ({ inputs }) => useSavedResult<{ a: number }>(api, "noise", inputs, true),
      { initialProps: { inputs: "k1" } },
    );
    await waitFor(() => expect(result.current.saved?.value).toEqual({ a: 1 }));
    expect(api.load).toHaveBeenCalledTimes(1);
    // A ping for a result that did not change: the list is read, the body is not.
    act(() => ping());
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(1));
    expect(api.load).toHaveBeenCalledTimes(1);
    // Someone with other choices saved theirs: this page keeps its own, so neither works it out again for the other.
    store.set("noise", { value: { a: 2 }, inputs: "k2", computedAt: null });
    act(() => ping());
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    expect(api.load).toHaveBeenCalledTimes(1);
    expect(result.current.state).toBe("current");
    // This page's inputs changed (its result is out of date) and someone saved one for them: it is read and shown.
    rerender({ inputs: "k3" });
    expect(result.current.state).toBe("stale");
    store.set("noise", { value: { a: 3 }, inputs: "k3", computedAt: null });
    act(() => ping());
    await waitFor(() => expect(result.current.saved?.value).toEqual({ a: 3 }));
    expect(result.current.state).toBe("current");
    // Removed by someone: what is shown stays.
    store.delete("noise");
    act(() => ping());
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(4));
    expect(result.current.saved?.value).toEqual({ a: 3 });
  });

  it("does not read back the one before while this page's own save is on its way", async () => {
    const { api, store } = memoryResults({ noise: { value: { a: 1 }, inputs: "k1" } });
    api.list = vi.fn(async () => [...store].map(([kind, v]) => ({ kind, inputs: v.inputs })));
    api.save = vi.fn(() => new Promise<string | null>(() => undefined));
    const { result } = renderHook(() => useSavedResult<{ a: number }>(api, "noise", "k2", true));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    act(() => result.current.save({ a: 2 }, "k2"));
    act(() => ping());
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(1));
    expect(api.load).toHaveBeenCalledTimes(1);
    expect(result.current.saved?.value).toEqual({ a: 2 });
  });

  it("catches up on a ping missed while the live connection was down", async () => {
    const { api, store } = memoryResults({ noise: { value: { a: 1 }, inputs: "k1" } });
    api.list = vi.fn(async () => [...store].map(([kind, v]) => ({ kind, inputs: v.inputs })));
    const { result } = renderHook(() => useSavedResult<{ a: number }>(api, "noise", "k2", true));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    act(() => ping({ up: false }));
    store.set("noise", { value: { a: 2 }, inputs: "k2", computedAt: null });
    act(() => ping({ up: true }));
    await waitFor(() => expect(result.current.saved?.value).toEqual({ a: 2 }));
    expect(api.list).toHaveBeenCalledTimes(1);
  });
});

describe("saved results in a tool", () => {
  it("tells whether the saved result matches the inputs now, and saves only for editors", async () => {
    const { api } = memoryResults({ noise: { value: 1, inputs: "a" } });
    const { result, rerender } = renderHook(
      ({ inputs, canSave }) => useSavedResult<number>(api, "noise", inputs, canSave),
      {
        initialProps: { inputs: "a", canSave: false },
      },
    );
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.state).toBe("current");
    rerender({ inputs: "b", canSave: false });
    expect(result.current.state).toBe("stale");
    act(() => result.current.save(2, "b"));
    expect(api.save).not.toHaveBeenCalled();
    rerender({ inputs: "b", canSave: true });
    act(() => result.current.save(2, "b"));
    expect(api.save).toHaveBeenCalledWith("noise", 2, "b");
    expect(result.current.state).toBe("current");
  });

  it("uses a fast result as saved while it matches, and works it out and saves it when the inputs change", async () => {
    const { api, store } = memoryResults({ "cost-quantities": { value: "saved", inputs: "a" } });
    const compute = vi.fn(async () => "fresh");
    const { result, rerender } = renderHook(
      ({ inputs }) => useLiveResult<string>(api, "cost-quantities", inputs, true, compute),
      { initialProps: { inputs: "a" as string | null } },
    );
    await waitFor(() => expect(result.current.value).toBe("saved"));
    expect(compute).not.toHaveBeenCalled();
    rerender({ inputs: "b" });
    await waitFor(() => expect(result.current.value).toBe("fresh"));
    expect(compute).toHaveBeenCalledTimes(1);
    expect(store.get("cost-quantities")).toMatchObject({ value: "fresh", inputs: "b" });
    rerender({ inputs: null });
    expect(result.current.value).toBeNull();
  });

  it("says when a result is out of date and offers to recalculate it", () => {
    const onRecalculate = vi.fn();
    render(
      withConsole(
        <SavedResultNotice
          state="stale"
          computedAt="2026-11-18T17:00:00.000Z"
          onRecalculate={onRecalculate}
        />,
      ),
    );
    expect(consoleText()).toMatch(/Out of date/);
    fireEvent.click(screen.getByRole("button", { name: "Recalculate" }));
    expect(onRecalculate).toHaveBeenCalled();
    cleanup();
    render(<SavedResultNotice state="current" />);
    expect(screen.getByText("Saved with the project.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("kept facts in the static viewer", () => {
  it("finds a request's fact under the key the API keeps it", () => {
    const q = (s: string) => new URLSearchParams(s);
    expect(factKeyOf("/api/calendar/holidays", q("country=de&year=2027&project=x"))).toBe("holidays/DE/2027");
    expect(factKeyOf("/api/calendar/climate", q("lat=52.52&lon=13.41"))).toBe("climate/52.5,13.4");
    expect(factKeyOf("/api/economy/indicators", q("code=deu&base=2023"))).toBe("economy/DEU/2023");
    expect(factKeyOf("/api/benefits/indicators", q("code=FRA"))).toBe("benefit-indicators/FRA");
    expect(factKeyOf("/api/economy/countries", q(""))).toBe("economy-countries");
    expect(factKeyOf("/api/places/search", q("q=x"))).toBeNull();
  });
});
