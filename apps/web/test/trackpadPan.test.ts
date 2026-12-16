import { describe, expect, it, vi } from "vitest";
import { isTrackpadSwipe, panOnTrackpad } from "../src/map/trackpadPan";

const wheel = (o: Partial<WheelEvent> & { wheelDeltaY?: number }) =>
  ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, ...o }) as WheelEvent & { wheelDeltaY?: number };

describe("panning the map with a trackpad", () => {
  it("tells a two-finger swipe from a mouse wheel and a pinch", () => {
    expect(isTrackpadSwipe(wheel({ deltaX: 3, deltaY: 1 }))).toBe(true);
    expect(isTrackpadSwipe(wheel({ deltaY: 6, wheelDeltaY: -18 }))).toBe(true);
    expect(isTrackpadSwipe(wheel({ deltaY: 100, wheelDeltaY: -120 }))).toBe(false);
    expect(isTrackpadSwipe(wheel({ deltaY: 3, deltaMode: 1 }))).toBe(false);
    // A pinch comes with Ctrl held.
    expect(isTrackpadSwipe(wheel({ deltaY: 2.5, ctrlKey: true }))).toBe(false);
    expect(isTrackpadSwipe(wheel({ deltaY: 2.5 }))).toBe(true);
    expect(isTrackpadSwipe(wheel({ deltaY: 100 }))).toBe(false);
  });

  it("pans by a swipe before the map's own wheel zoom sees it, and leaves a mouse wheel to zoom", () => {
    const el = document.createElement("div");
    const canvas = el.appendChild(document.createElement("canvas"));
    const panBy = vi.fn();
    const zoom = vi.fn();
    el.addEventListener("wheel", zoom);
    const off = panOnTrackpad({ getCanvasContainer: () => el, panBy } as never);
    const send = (init: WheelEventInit & { wheelDeltaY?: number }) => {
      const ev = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
      if (init.wheelDeltaY !== undefined)
        Object.defineProperty(ev, "wheelDeltaY", { value: init.wheelDeltaY });
      canvas.dispatchEvent(ev);
      return ev;
    };
    const swipe = send({ deltaX: 4, deltaY: 10 });
    expect(panBy).toHaveBeenLastCalledWith([4, 10], { animate: false });
    expect(swipe.defaultPrevented).toBe(true);
    expect(zoom).not.toHaveBeenCalled();
    send({ deltaY: 100, wheelDeltaY: -120, ctrlKey: true });
    expect(zoom).toHaveBeenCalledTimes(1);
    off();
    send({ deltaX: 4, deltaY: 10 });
    expect(panBy).toHaveBeenCalledTimes(1);
  });
});
