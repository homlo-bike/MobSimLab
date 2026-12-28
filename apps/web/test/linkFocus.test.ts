import { afterEach, describe, expect, it, vi } from "vitest";
import { focusWhenShown, populationAsked, populationShown, wantPopulation } from "../src/workspace/linkFocus";

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("where a link to another tab lands", () => {
  it("focuses the part once it shows, making a heading focusable, and scrolls its box", () => {
    vi.useFakeTimers();
    let heading: HTMLElement | null = null;
    const box = document.createElement("div");
    const scrolled = vi.fn();
    box.scrollIntoView = scrolled;
    focusWhenShown(() => (heading ? { focus: heading, scroll: box } : null));
    vi.advanceTimersByTime(300);
    heading = document.createElement("h3");
    box.append(heading);
    document.body.append(box);
    vi.advanceTimersByTime(100);
    expect(document.activeElement).toBe(heading);
    expect(heading.tabIndex).toBe(-1);
    expect(scrolled).toHaveBeenCalledWith({ block: "start" });
  });

  it("gives up after five seconds and lands on the fallback", () => {
    vi.useFakeTimers();
    const box = document.createElement("div");
    document.body.append(box);
    const find = vi.fn(() => null);
    focusWhenShown(find, () => ({ focus: box }));
    vi.advanceTimersByTime(10_000);
    expect(find).toHaveBeenCalledTimes(50);
    expect(document.activeElement).toBe(box);
  });

  it("stops waiting when cancelled, so focus does not jump later", () => {
    vi.useFakeTimers();
    let heading: HTMLElement | null = null;
    const stop = focusWhenShown(() => (heading ? { focus: heading } : null));
    stop();
    heading = document.createElement("h3");
    document.body.append(heading);
    vi.advanceTimersByTime(1_000);
    expect(document.activeElement).not.toBe(heading);
  });

  it("keeps the Population ask until the panel took focus, and not after ten seconds", () => {
    vi.useFakeTimers();
    wantPopulation();
    expect(populationAsked()).toBe(true);
    expect(populationAsked()).toBe(true);
    populationShown();
    expect(populationAsked()).toBe(false);
    wantPopulation();
    vi.advanceTimersByTime(11_000);
    expect(populationAsked()).toBe(false);
  });
});
