import type { Map as MapLibreMap } from "maplibre-gl";

/** How long after a trackpad scroll the next wheel events still belong to the same swipe (its glide), ms. */
const SWIPE_MS = 400;

/** A wheel event's fields used to tell a trackpad from a mouse wheel. */
export interface WheelLike {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  /** Chrome and Safari: 120 a notch of a mouse wheel. */
  wheelDeltaY?: number;
}

/**
 * Purpose: whether a wheel event is a two-finger swipe on a trackpad, not a mouse wheel turned or a pinch (which
 * the browser sends with Ctrl held). A mouse wheel scrolls by lines (Firefox) or by notches of 120 (Chrome,
 * Safari) and never sideways.
 */
export function isTrackpadSwipe(ev: WheelLike): boolean {
  if (ev.ctrlKey || ev.deltaMode !== 0) return false;
  if (ev.deltaX !== 0) return true;
  const notch = ev.wheelDeltaY;
  if (notch !== undefined && notch !== 0) return Math.abs(notch) % 120 !== 0;
  // No notch to go by: a mouse wheel moves by whole steps of tens of pixels.
  return !Number.isInteger(ev.deltaY) || Math.abs(ev.deltaY) < 40;
}

/**
 * Purpose: a two-finger swipe on a trackpad pans the map, as on a whiteboard, instead of zooming it; a pinch and a
 * mouse wheel still zoom (asked for on a Magic Trackpad, where pressing to drag the map is awkward).
 * Side effects: listens to the map's wheel events until the returned function is called.
 */
export function panOnTrackpad(map: Pick<MapLibreMap, "getCanvasContainer" | "panBy">): () => void {
  const el = map.getCanvasContainer();
  let swipeUntil = 0;
  const onWheel = (ev: WheelEvent) => {
    const now = performance.now();
    const swipe =
      !ev.ctrlKey &&
      ev.deltaMode === 0 &&
      (now < swipeUntil || isTrackpadSwipe(ev as WheelEvent & WheelLike));
    if (!swipe) return;
    swipeUntil = now + SWIPE_MS;
    // Before the map's own wheel zoom, which listens on the same element.
    ev.preventDefault();
    ev.stopImmediatePropagation();
    map.panBy([ev.deltaX, ev.deltaY], { animate: false });
  };
  el.addEventListener("wheel", onWheel, { capture: true, passive: false });
  return () => el.removeEventListener("wheel", onWheel, { capture: true });
}
