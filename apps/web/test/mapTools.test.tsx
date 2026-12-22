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

  it("show on the page itself, so the scrolling tool column does not cut them off, and follow the button when the column scrolls", () => {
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
    // Another part of the page scrolling (the message console moving to its newest line) leaves it alone.
    const other = document.createElement("div");
    document.body.append(other);
    act(() => {
      other.dispatchEvent(new Event("scroll"));
    });
    expect(screen.getByRole("tooltip").style.top).toBe("314.5px");
    other.remove();
    // The column scrolling moves it with the button, and it is hidden while the button is out of the column.
    const column = container.querySelector(".map-tools") as HTMLElement;
    column.getBoundingClientRect = () => ({
      ...box,
      top: 100,
      bottom: 400,
      x: 0,
      y: 100,
      toJSON: () => ({}),
    });
    item.getBoundingClientRect = () => ({
      ...box,
      top: 200,
      bottom: 229,
      x: box.left,
      y: 200,
      toJSON: () => ({}),
    });
    act(() => {
      column.dispatchEvent(new Event("scroll"));
    });
    expect(screen.getByRole("tooltip").style.top).toBe("214.5px");
    item.getBoundingClientRect = () => ({
      ...box,
      top: 420,
      bottom: 449,
      x: box.left,
      y: 420,
      toJSON: () => ({}),
    });
    act(() => {
      column.dispatchEvent(new Event("scroll"));
    });
    expect(document.querySelector<HTMLElement>("[role=tooltip]")?.style.visibility).toBe("hidden");
  });
});
