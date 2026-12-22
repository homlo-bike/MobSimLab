import { useEffect, useLayoutEffect, useState } from "react";

/** The chosen item of a strip: a selected tab or the current page. */
const CHOSEN = "[aria-selected='true'], [aria-current='page']";

/**
 * Purpose: mark which ends of a sideways-scrolling strip hide more items, as `data-more-left` and
 * `data-more-right` (in screen terms, also in right-to-left languages), for the `.scroll-fade` edge in index.css.
 * Inputs: the strip.
 * Side effects: sets or removes the two attributes.
 */
export function markHiddenEnds(el: HTMLElement): void {
  const max = el.scrollWidth - el.clientWidth;
  const rtl = getComputedStyle(el).direction === "rtl";
  // Right to left, scrollLeft runs from 0 (the start, at the right) down to -max.
  const left = rtl ? max + el.scrollLeft : el.scrollLeft;
  const right = max - left;
  el.toggleAttribute("data-more-left", left > 1);
  el.toggleAttribute("data-more-right", right > 1);
}

/**
 * Purpose: scroll a strip sideways just enough that its chosen item is in full view.
 * Inputs: the strip.
 * Side effects: changes the strip's scrollLeft; scrolls nothing else.
 */
export function showChosen(el: HTMLElement): void {
  const item = el.querySelector<HTMLElement>(CHOSEN);
  if (!item) return;
  const box = el.getBoundingClientRect();
  const it = item.getBoundingClientRect();
  if (it.left < box.left) el.scrollLeft -= box.left - it.left;
  else if (it.right > box.right) el.scrollLeft += it.right - box.right;
}

/**
 * Purpose: a sideways-scrolling strip of tabs that shows when more tabs are out of sight, by fading the edge they
 * hide behind, and keeps its chosen tab in view. Give the returned ref to the scrolling element and add the class
 * `scroll-fade`. Fingers find the hidden tabs by swiping; the fade says there are some.
 * Inputs: `chosen`, any value that changes when another item is chosen.
 * Outputs: a callback ref for the strip.
 * Side effects: while the strip is mounted, follows its scrolling and the size of the strip and of its items (a
 * font loading, a tab added, a count growing).
 */
export function useScrollFade(chosen: unknown): (el: HTMLElement | null) => void {
  const [el, setEl] = useState<HTMLElement | null>(null);
  // Every render can add, remove or relabel an item.
  useLayoutEffect(() => {
    if (el) markHiddenEnds(el);
  });
  useLayoutEffect(() => {
    if (el) showChosen(el);
  }, [el, chosen]);
  useEffect(() => {
    if (!el) return;
    const update = () => markHiddenEnds(el);
    el.addEventListener("scroll", update, { passive: true });
    if (typeof ResizeObserver === "undefined") return () => el.removeEventListener("scroll", update);
    const sizes = new ResizeObserver(update);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(el);
      for (const item of el.children) sizes.observe(item);
    };
    watch();
    const items = new MutationObserver(watch);
    items.observe(el, { childList: true });
    return () => {
      el.removeEventListener("scroll", update);
      sizes.disconnect();
      items.disconnect();
    };
  }, [el]);
  return setEl;
}
