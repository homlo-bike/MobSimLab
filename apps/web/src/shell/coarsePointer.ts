/**
 * Purpose: whether the device's main pointer is a finger (a phone or tablet), by the `(pointer: coarse)` media query.
 * Outputs: true on touch screens, false with a mouse or trackpad, and false where matchMedia is missing (tests).
 */
export function coarsePointer(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer: coarse)").matches);
}

/**
 * Purpose: whether larger touch targets are on: the account's setting once the planner has set it, otherwise on
 * for touch screens and off with a mouse.
 * Inputs: the account's `largerTargets` setting (absent until it is changed once).
 */
export function largerTargetsOn(setting: boolean | undefined): boolean {
  return setting ?? coarsePointer();
}
