import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MapToolButton, labelPlace } from "../src/map/MapTools";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** A button's box on the page, as getBoundingClientRect gives it. */
const box = { top: 300, bottom: 329, left: 860, right: 889, height: 29, width: 29 };

describe("map tool button names", () => {
  it("sit beside the button to the left, on the page", () => {
    expect(labelPlace(box)).toEqual({
      top: 314.5,
      right: document.documentElement.clientWidth - 860 + 8,
    });
  });

  it("show on the page itself, so the scrolling tool column does not cut them off, and go when it scrolls", () => {
    vi.useFakeTimers();
    const { container } = render(
      <div className="map-tools">
        <MapToolButton label="Draw track" icon="M0 0" onClick={() => {}} />
      </div>,
    );
    const item = container.querySelector(".map-tool-item") as HTMLElement;
    item.getBoundingClientRect = () => ({ ...box, x: box.left, y: box.top, toJSON: () => box });
    fireEvent.pointerEnter(item, { pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(2100));
    const tip = screen.getByRole("tooltip");
    expect(tip.textContent).toBe("Draw track");
    expect(tip.parentElement).toBe(document.body);
    expect(container.contains(tip)).toBe(false);
    expect(tip.style.top).toBe("314.5px");
    expect(screen.getByRole("button", { name: "Draw track" }).getAttribute("aria-describedby")).toBe(tip.id);
    act(() => {
      container.querySelector(".map-tools")!.dispatchEvent(new Event("scroll"));
    });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
