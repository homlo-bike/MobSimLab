import { afterEach, describe, expect, it, vi } from "vitest";
import { focusWhenShown, takePopulation, wantPopulation } from "../src/workspace/linkFocus";

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("where a link to another tab lands", () => {
  it("focuses the part once it shows, making a heading focusable", () => {
    vi.useFakeTimers();
    let heading: HTMLElement | null = null;
    focusWhenShown(() => heading);
    vi.advanceTimersByTime(300);
    heading = document.createElement("h3");
    document.body.append(heading);
    vi.advanceTimersByTime(100);
    expect(document.activeElement).toBe(heading);
    expect(heading.tabIndex).toBe(-1);
  });

  it("gives up after five seconds", () => {
    vi.useFakeTimers();
    const find = vi.fn(() => null);
    focusWhenShown(find);
    vi.advanceTimersByTime(10_000);
    expect(find).toHaveBeenCalledTimes(50);
  });

  it("takes the Population ask once, and not after ten seconds", () => {
    vi.useFakeTimers();
    wantPopulation();
    expect(takePopulation()).toBe(true);
    expect(takePopulation()).toBe(false);
    wantPopulation();
    vi.advanceTimersByTime(11_000);
    expect(takePopulation()).toBe(false);
  });
});
