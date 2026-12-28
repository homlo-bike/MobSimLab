// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Where a link to another tab lands: the part it names is brought into view and given keyboard focus, so a
 * keyboard or screen reader user goes on from there instead of from a button that is gone.
 */

/** How long to wait for the part to appear (it can be a download of its own), in tries of `TRY_MS`. */
const TRIES = 50;
const TRY_MS = 100;

/**
 * Purpose: scroll a part of the page into view and focus it once it is there.
 * Inputs: a function that finds the element (null until it shows). Side effects: polls for up to five seconds;
 * an element that cannot take focus gets tabIndex -1 first.
 */
export function focusWhenShown(find: () => HTMLElement | null): void {
  let tries = 0;
  const step = () => {
    const el = find();
    if (!el) {
      if (++tries < TRIES) setTimeout(step, TRY_MS);
      return;
    }
    if (!el.hasAttribute("tabindex")) el.tabIndex = -1;
    el.scrollIntoView?.({ block: "start" });
    el.focus({ preventScroll: true });
  };
  step();
}

/** When "Open GIS › Population" was pressed (ms), so the GIS tab brings its Population panel into view. */
let populationAt = 0;

/** Purpose: ask the GIS tab to bring the Population panel into view when it shows. Side effects: remembers it. */
export function wantPopulation(): void {
  populationAt = Date.now();
}

/**
 * Purpose: whether the Population panel was asked for in the last ten seconds; a later visit to the Regions
 * view is not taken for the link. Side effects: forgets the ask.
 */
export function takePopulation(): boolean {
  const asked = Date.now() - populationAt < 10_000;
  populationAt = 0;
  return asked;
}
