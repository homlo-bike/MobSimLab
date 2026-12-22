import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { onMapPress } from "../src/map/mapPress";

afterEach(() => vi.useRealTimers());

/** A map that records its handlers, so a test can send it events. */
function fakeMap() {
  const handlers = new Map<string, (ev: unknown) => void>();
  const map = {
    on: (type: string, f: (ev: unknown) => void) => handlers.set(type, f),
    off: (type: string) => handlers.delete(type),
  } as unknown as MapLibreMap;
  return { map, send: (type: string, ev: unknown = {}) => handlers.get(type)?.(ev) };
}
const finger = (n: number) => ({ originalEvent: { touches: { length: n } } });

describe("map press", () => {
  it("leaves out the mouse events a browser sends after a tap, and follows the mouse again later", () => {
    vi.useFakeTimers();
    const { map, send } = fakeMap();
    const down = vi.fn();
    const up = vi.fn();
    onMapPress(map, { down, up });
    send("touchstart", finger(1));
    send("touchend", finger(0));
    expect([down.mock.calls.length, up.mock.calls.length]).toEqual([1, 1]);
    // The same tap again, as mouse events: one press, not two.
    send("mousedown");
    send("mouseup");
    expect([down.mock.calls.length, up.mock.calls.length]).toEqual([1, 1]);
    vi.advanceTimersByTime(1000);
    send("mousedown");
    send("mouseup");
    expect([down.mock.calls.length, up.mock.calls.length]).toEqual([2, 2]);
  });

  it("drops a press when a second finger comes", () => {
    const { map, send } = fakeMap();
    const up = vi.fn();
    const cancel = vi.fn();
    onMapPress(map, { up, cancel });
    send("touchstart", finger(1));
    send("touchstart", finger(2));
    send("touchend", finger(0));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(up).not.toHaveBeenCalled();
  });
});
