import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOVER_DELAY_MS, HoverLabel } from "../src/shell/HoverLabel";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function page() {
  render(
    <>
      <button type="button" className="icon-btn" aria-label="Close">
        <svg aria-hidden="true" />
      </button>
      <button type="button" className="icon-btn" aria-label="Undo" data-hover-label="Undo (Ctrl+Z)" />
      <button type="button" className="btn">
        Save
      </button>
      <HoverLabel />
    </>,
  );
}

const label = () => screen.queryByTestId("hover-label");

describe("HoverLabel", () => {
  it("shows an icon button's label only after the pointer rests on it for 2 seconds", () => {
    page();
    fireEvent.pointerOver(screen.getByRole("button", { name: "Close" }), { pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(HOVER_DELAY_MS - 1));
    expect(label()).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(label()?.textContent).toBe("Close");
    expect(label()?.getAttribute("aria-hidden")).toBe("true");
  });

  it("hides when the pointer leaves or clicks, and never shows for a short pass", () => {
    page();
    const close = screen.getByRole("button", { name: "Close" });
    fireEvent.pointerOver(close, { pointerType: "mouse" });
    fireEvent.pointerOut(close, { pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(HOVER_DELAY_MS));
    expect(label()).toBeNull();

    fireEvent.pointerOver(close, { pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(HOVER_DELAY_MS));
    expect(label()).not.toBeNull();
    fireEvent.pointerDown(close);
    expect(label()).toBeNull();
  });

  it("shows the shortcut text when a button gives one", () => {
    page();
    fireEvent.pointerOver(screen.getByRole("button", { name: "Undo" }), { pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(HOVER_DELAY_MS));
    expect(label()?.textContent).toBe("Undo (Ctrl+Z)");
  });

  it("shows at once on keyboard focus and hides on Escape", () => {
    page();
    act(() => screen.getByRole("button", { name: "Close" }).focus());
    expect(label()?.textContent).toBe("Close");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(label()).toBeNull();
  });

  it("ignores touch and buttons with text", () => {
    page();
    fireEvent.pointerOver(screen.getByRole("button", { name: "Close" }), { pointerType: "touch" });
    fireEvent.pointerOver(screen.getByRole("button", { name: "Save" }), { pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(HOVER_DELAY_MS));
    expect(label()).toBeNull();
  });
});
