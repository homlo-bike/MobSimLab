import { useState, useSyncExternalStore } from "react";

/** Purpose: hear the page being shown or hidden. Output: the function that stops hearing it. */
function subscribe(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

/** Purpose: whether the page can be seen now (not a tab in the background, a minimised window or a locked screen). */
function visibleNow(): boolean {
  return document.visibilityState !== "hidden";
}

/** Purpose: whether the page can be seen; the component renders again when that changes. */
export function usePageVisible(): boolean {
  return useSyncExternalStore(subscribe, visibleNow, () => true);
}

/**
 * Purpose: `value` while the page can be seen; while it is hidden, the value it had when it was last seen, and the
 * latest value again as soon as it is shown. For what the page draws from a drawing that another tab or person
 * changes: a hidden page does not work it out again for every change, only once for the latest when it is shown.
 * A Simulator tab left open in the background built the railway on the server again after each save of the rail
 * editor in another tab, a new engine each time (Syria, 22 Dec: 1,802 engines in a day, the waits for a free one
 * climbing to over a minute).
 * Inputs: the value: one that stays the same object while it does not change (a prop, a drawing, a memo, a string or
 * number), since a new object on every render would be taken again on every render. Output: the value to draw from.
 */
export function useHeldWhileHidden<T>(value: T): T {
  const visible = usePageVisible();
  const [held, setHeld] = useState(() => value);
  // Kept up to date while seen (React's pattern for state that follows a prop), so it is there once hidden.
  if (visible && held !== value) setHeld(() => value);
  return visible ? value : held;
}
