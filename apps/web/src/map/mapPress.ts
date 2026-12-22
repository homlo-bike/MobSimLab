import type { Map as MapLibreMap, MapMouseEvent, MapTouchEvent } from "maplibre-gl";

/**
 * A press on the map by mouse or by one finger: MapLibre's mouse and touch events share these fields. MapLibre sends
 * `mousedown`, `mousemove` and `mouseup` for a mouse only; a finger sends `touchstart`, `touchmove` and `touchend`.
 */
export type MapPress = MapMouseEvent | MapTouchEvent;

/**
 * Half the side of the box a finger hits on the map, px. With the street lines' 24 px wide hit layer on touch screens
 * (12 px either side), a finger reaches a line within 22 px: a 44 px target (WCAG 2.5.5), padded once.
 */
export const TOUCH_HIT_PX = 10;

/** Purpose: whether the press or click came from a finger. Inputs: a MapLibre mouse or touch event. */
export function byTouch(ev: { originalEvent?: Event }): boolean {
  const e = ev.originalEvent;
  if (!e) return false;
  // A touch event, without TouchEvent itself, which some desktop browsers do not define.
  if ("touches" in e) return true;
  // A tap reaches the map as a click (a PointerEvent in current browsers) that says which pointer made it.
  return "pointerType" in e && (e as PointerEvent).pointerType === "touch";
}

/**
 * Purpose: the box around a press or click to look for map features in: `mousePx` either side for a mouse, at least
 * TOUCH_HIT_PX for a finger.
 * Inputs: the event and the half-side for a mouse, px.
 * Outputs: the box as `queryRenderedFeatures` takes it.
 */
export function hitBox(
  ev: { point: { x: number; y: number }; originalEvent?: Event },
  mousePx: number,
): [[number, number], [number, number]] {
  const d = byTouch(ev) ? Math.max(mousePx, TOUCH_HIT_PX) : mousePx;
  const { x, y } = ev.point;
  return [
    [x - d, y - d],
    [x + d, y + d],
  ];
}

/** How long after a finger lifts the mouse events a browser sends for the same tap are still left out, ms. */
const TAP_MOUSE_MS = 800;

/**
 * Purpose: follow a press on the map, its drag and its release, by mouse or by one finger, with the same handlers.
 * A second finger, or the browser taking the touch over, drops the press with `cancel` instead of `up` (the map
 * pinches as usual). A handler that takes the press calls `ev.preventDefault()` in `down`, which keeps the map
 * from panning for that press with either.
 * Inputs: the map and the handlers.
 * Outputs: a function that stops listening.
 * Side effects: adds and removes listeners on the map.
 */
export function onMapPress(
  map: MapLibreMap,
  h: {
    down?: (ev: MapPress) => void;
    move?: (ev: MapPress) => void;
    up?: (ev: MapPress) => void;
    cancel?: () => void;
  },
): () => void {
  let finger = false;
  // After a tap the browser also sends mouse events for it; those are the same press, so they are left out.
  let touchedAt = -Infinity;
  const fromTap = () => performance.now() - touchedAt < TAP_MOUSE_MS;
  const down = (ev: MapPress) => h.down?.(ev);
  const move = (ev: MapPress) => h.move?.(ev);
  const up = (ev: MapPress) => h.up?.(ev);
  const mouseDown = (ev: MapPress) => !fromTap() && down(ev);
  const mouseMove = (ev: MapPress) => !fromTap() && move(ev);
  const mouseUp = (ev: MapPress) => !fromTap() && up(ev);
  const touchStart = (ev: MapTouchEvent) => {
    touchedAt = performance.now();
    const fingers = ev.originalEvent.touches.length;
    if (fingers === 1) {
      finger = true;
      down(ev);
    } else if (finger) {
      // A pinch: the press is dropped, not released where the fingers are.
      finger = false;
      h.cancel?.();
    }
  };
  const touchMove = (ev: MapTouchEvent) => {
    if (finger && ev.originalEvent.touches.length === 1) move(ev);
  };
  const touchEnd = (ev: MapTouchEvent) => {
    touchedAt = performance.now();
    if (!finger) return;
    finger = false;
    up(ev);
  };
  const touchCancel = () => {
    if (!finger) return;
    finger = false;
    h.cancel?.();
  };
  map.on("mousedown", mouseDown);
  map.on("mousemove", mouseMove);
  map.on("mouseup", mouseUp);
  map.on("touchstart", touchStart);
  map.on("touchmove", touchMove);
  map.on("touchend", touchEnd);
  map.on("touchcancel", touchCancel);
  return () => {
    map.off("mousedown", mouseDown);
    map.off("mousemove", mouseMove);
    map.off("mouseup", mouseUp);
    map.off("touchstart", touchStart);
    map.off("touchmove", touchMove);
    map.off("touchend", touchEnd);
    map.off("touchcancel", touchCancel);
  };
}
