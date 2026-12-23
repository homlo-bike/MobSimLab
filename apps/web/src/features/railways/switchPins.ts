import type { Network, RailView, Switch, SwitchPin } from "./types";

/** How far a switch's chainage and its pin's may differ and still be one, m. */
const SAME_M = 0.01;

/** How far a pin may lie from where its switch was built before it is taken again there, m. */
const MOVED_M = 0.5;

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
    // A pin that holds, at the chainage the switch was built at and where it was built: nothing to change. A pin
    // the build did not follow (too far off a track drawn anew) is taken again where the switch is now, so it
    // cannot pull the switch back there later.
    if (
      holds &&
      Math.abs(w.s - b.pin.s) <= SAME_M &&
      Math.hypot(w.pin!.x - b.pin.x, w.pin!.y - b.pin.y) <= MOVED_M
    )
      return w;
    changed = true;
    return { ...w, s: b.pin.s, pin: { x: b.pin.x, y: b.pin.y, s: b.pin.s } };
  });
  return changed ? { ...doc, switches } : doc;
}

/**
 * Purpose: whether a switch of the drawing other than a merge, on a track in use, has no pin that holds
 * (`pinSwitches` would pin it).
 */
export function needsPins(doc: Network): boolean {
  // Abandoned tracks are drawn only and take no switches: switches on them are never built, so never pinned.
  const used = new Set(doc.tracks.filter((t) => t.existing_track !== "abandoned").map((t) => t.id));
  return doc.switches.some(
    (w) => w.kind !== "merge" && used.has(w.track) && !(w.pin && Math.abs(w.pin.s - w.s) <= SAME_M),
  );
}

/**
 * Purpose: the chainage a switch was built at in a build of the drawing: its pin's there (`RailView` switches), else
 * its saved one. A pinned switch's saved chainage can lag behind where a reshaped track put it until the drawing is
 * pinned again, and an edit that moves switches to another track measures from where they are.
 */
export function builtS(
  w: Switch,
  view: { switches: { id: number; track: number; pin?: SwitchPin }[] },
): number {
  const b = view.switches.find((x) => x.id === w.id);
  return b?.pin && b.track === w.track ? b.pin.s : w.s;
}

/**
 * Purpose: a switch moved by an edit to another track or chainage that is still the same place on the map (a split
 * or a join of its track): its pin goes with it, so it still holds. A pin that no longer held stays as it was.
 */
export function movedAlong(w: Switch, track: number, s: number): Switch {
  const holds = !!w.pin && Math.abs(w.pin.s - w.s) <= SAME_M;
  return { ...w, track, s, ...(holds ? { pin: { ...w.pin!, s } } : {}) };
}
