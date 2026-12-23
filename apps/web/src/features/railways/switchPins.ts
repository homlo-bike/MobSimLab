import type { Network, RailView } from "./types";

/** How far a switch's chainage and its pin's may differ and still be one, m. */
const SAME_M = 0.01;

/**
 * Purpose: the drawing with each switch pinned where the build put it (`Switch.pin`), so that a later change to its
 * track's curves (a mode, a radius, a station at the track's start) does not move it along the track: a switch
 * is saved by its chainage, which such a change gives another place (Syria test, 23 Dec 2026: 285 switches moved,
 * one by 466 m). A switch without a pin, or whose pin was taken at another chainage (moved since by something
 * that left the pin), is pinned where it was built; a pinned switch the build moved along its reshaped track
 * takes the chainage it has now. Merges stay at their track's end and are not pinned.
 * Inputs: the drawing and the full build of that same drawing. Output: the drawing, the same object when
 * nothing changed (pure).
 */
export function pinSwitches(doc: Network, view: RailView): Network {
  const built = new Map(view.switches.map((w) => [w.id, w]));
  let changed = false;
  const switches = doc.switches.map((w) => {
    const b = built.get(w.id);
    if (!b?.pin || b.track !== w.track || w.kind === "merge") return w;
    const holds = !!w.pin && Math.abs(w.pin.s - w.s) <= SAME_M;
    if (holds && Math.abs(w.s - b.pin.s) <= SAME_M) return w;
    changed = true;
    return { ...w, s: b.pin.s, pin: { x: b.pin.x, y: b.pin.y, s: b.pin.s } };
  });
  return changed ? { ...doc, switches } : doc;
}

/** Purpose: whether a switch of the drawing other than a merge has no pin that holds (`pinSwitches` would pin it). */
export function needsPins(doc: Network): boolean {
  return doc.switches.some((w) => w.kind !== "merge" && !(w.pin && Math.abs(w.pin.s - w.s) <= SAME_M));
}
