import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { runNeedsCalculation, useRunCalculation } from "../src/workspace/useCalculatedResults";

describe("Sim Lab's Run and the tabs' results", () => {
  const base = { ready: true, pending: false, stale: false, busy: false };
  it("starts nothing while the results are current", () => {
    expect(runNeedsCalculation(base)).toBe(false);
  });
  it("calculates when they are out of date or were never worked out", () => {
    expect(runNeedsCalculation({ ...base, stale: true })).toBe(true);
    expect(runNeedsCalculation({ ...base, pending: true })).toBe(true);
  });
  it("starts nothing while a calculation runs, or before the kept results were read", () => {
    expect(runNeedsCalculation({ ...base, stale: true, busy: true })).toBe(false);
    expect(runNeedsCalculation({ ...base, stale: true, ready: false })).toBe(false);
  });
});

describe("a Run asked before the results could be worked out", () => {
  const base = { ready: true, pending: false, stale: false, busy: false };
  function setup(state: typeof base, key = "p\u0000default") {
    const start = vi.fn();
    const hook = renderHook(({ s, k }) => useRunCalculation(s, k, start), {
      initialProps: { s: state, k: key },
    });
    return { start, hook };
  }

  it("calculates at once when it can", () => {
    const { start, hook } = setup({ ...base, pending: true });
    act(() => hook.result.current());
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("calculates once the kept results were read, if they still need it", () => {
    const { start, hook } = setup({ ...base, ready: false });
    act(() => hook.result.current());
    expect(start).not.toHaveBeenCalled();
    hook.rerender({ s: { ...base, pending: true }, k: "p\u0000default" });
    expect(start).toHaveBeenCalledTimes(1);
    // Only once: the Run is not asked again.
    hook.rerender({ s: { ...base, stale: true }, k: "p\u0000default" });
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("calculates once the calculation under way ended, and not when that made them current", () => {
    const first = setup({ ...base, stale: true, busy: true });
    act(() => first.hook.result.current());
    first.hook.rerender({ s: { ...base, stale: true }, k: "p\u0000default" });
    expect(first.start).toHaveBeenCalledTimes(1);

    const second = setup({ ...base, stale: true, busy: true });
    act(() => second.hook.result.current());
    second.hook.rerender({ s: base, k: "p\u0000default" });
    expect(second.start).not.toHaveBeenCalled();
  });

  it("forgets the Run when the scenario shown changes", () => {
    const { start, hook } = setup({ ...base, ready: false });
    act(() => hook.result.current());
    hook.rerender({ s: { ...base, ready: false }, k: "p\u0000other" });
    hook.rerender({ s: { ...base, pending: true }, k: "p\u0000other" });
    expect(start).not.toHaveBeenCalled();
  });
});
