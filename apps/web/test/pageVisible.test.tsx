import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useHeldWhileHidden } from "../src/shell/usePageVisible";

/** Purpose: show or hide the page, as the browser does when its tab goes to the background or comes back. */
function setHidden(hidden: boolean): void {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => (hidden ? "hidden" : "visible"),
  });
  document.dispatchEvent(new Event("visibilitychange"));
}

afterEach(() => {
  setHidden(false);
  cleanup();
});

describe("what a page in the background draws from", () => {
  it("follows the value while the page is seen", () => {
    const { result, rerender } = renderHook(({ v }) => useHeldWhileHidden(v), {
      initialProps: { v: { n: 1 } },
    });
    expect(result.current).toEqual({ n: 1 });
    const two = { n: 2 };
    rerender({ v: two });
    expect(result.current).toBe(two);
  });

  it("keeps the last value seen while hidden, and takes the latest once shown again", () => {
    const one = { n: 1 };
    const { result, rerender } = renderHook(({ v }) => useHeldWhileHidden(v), { initialProps: { v: one } });
    act(() => setHidden(true));
    // Saves made in another tab: nothing new to build from while hidden.
    rerender({ v: { n: 2 } });
    rerender({ v: { n: 3 } });
    expect(result.current).toBe(one);
    const four = { n: 4 };
    rerender({ v: four });
    act(() => setHidden(false));
    expect(result.current).toBe(four);
  });

  it("a page opened in the background waits with what it first had", () => {
    setHidden(true);
    const { result, rerender } = renderHook(({ v }) => useHeldWhileHidden(v), {
      initialProps: { v: null as { n: number } | null },
    });
    rerender({ v: { n: 1 } });
    expect(result.current).toBeNull();
    act(() => setHidden(false));
    expect(result.current).toEqual({ n: 1 });
  });
});
