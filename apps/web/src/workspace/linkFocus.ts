// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Where a link to another tab lands: the part it names is brought into view and given keyboard focus, so a
 * keyboard or screen reader user goes on from there instead of from a button that is gone.
 */

/** How long to wait for the part to appear (it can be a download of its own), in tries of `TRY_MS`. */
const TRIES = 50;
const TRY_MS = 100;

/** Where a link lands: the element to focus, and the one to scroll into view (its box, with its scroll margin). */
export interface LinkTarget {
  focus: HTMLElement;
  scroll?: HTMLElement;
}

/**
 * Purpose: scroll a part of the page into view and focus it once it is there.
 * Inputs: a function that finds it (null until it shows), one that finds what to use instead when it never
 * shows (such as the panel's box when its content failed to load), and what to do once it landed (forget the ask:
 * not before, as React's StrictMode runs an effect twice and the first run's wait is cancelled).
 * Output: a function that stops waiting (for an effect's cleanup, so focus does not jump once the person has moved
 * on). Side effects: polls for up to five seconds; an element that cannot take focus gets tabIndex -1 first.
 */
export function focusWhenShown(
  find: () => LinkTarget | null,
  fallback?: () => LinkTarget | null,
  onLand?: () => void,
): () => void {
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const land = ({ focus, scroll = focus }: LinkTarget) => {
    if (!focus.hasAttribute("tabindex")) focus.tabIndex = -1;
    scroll.scrollIntoView?.({ block: "start" });
    focus.focus({ preventScroll: true });
    onLand?.();
  };
  const step = () => {
    const target = find();
    if (target) return land(target);
    if (++tries < TRIES) timer = setTimeout(step, TRY_MS);
    else {
      const instead = fallback?.();
      if (instead) land(instead);
    }
  };
  step();
  return () => clearTimeout(timer);
}

/** When "Open GIS › Population" was pressed (ms), so the GIS tab brings its Population panel into view. */
let populationAt = 0;

/** Purpose: ask the GIS tab to bring the Population panel into view when it shows. Side effects: remembers it. */
export function wantPopulation(): void {
  populationAt = Date.now();
}

/**
 * Purpose: whether the Population panel was asked for in the last ten seconds; a later visit to the Regions
 * view is not taken for the link.
 */
export function populationAsked(): boolean {
  return Date.now() - populationAt < 10_000;
}

/** Purpose: forget the ask, once the panel took focus. */
export function populationShown(): void {
  populationAt = 0;
}
