# ADR-0053: Switches pinned to their place on the map

- Status: Accepted
- Date: 2026-12-23
- Deciders: product owner
- Related: ADR-0030

## Context

A switch is saved by its track and its chainage `s`, measured along the track as the engine builds it (ADR-0030).
Anything that changes a track's curves changes the length of the track before a switch, so the switch moves along
the track without anyone touching it. That includes a mode change, which gives the points the mode's own radius, a
radius or a point changed, or a station at the track's start that changes length. The further along the track a
switch sits, the more it moves. In the Syria test on 23 Dec 2026, 285 switches moved more than 1 m. On the
Aleppo–Raqqa–Deir ez-Zor line they moved up to 466 m after its mode alone was changed. A track drawn smoothly
off a moved turnout then jogged sideways to its first point (Homlo's comment on track 183 at Homs).
The product owner chose (2026-12-23) to pin switches to their place on the map.

## Decision

A switch may carry a pin: the point on the map, in the drawing's local metres, where its start lies, with the
chainage it had there (`Switch.pin`: `x`, `y`, `s`). The build puts a pinned switch at the point of its track's
centre line nearest the pin. Where the line passes the pin more than once, it takes the pass nearest the saved
chainage. The rest of the build, the checks, the signals and the topology then measure the switch there.

- A pin holds only while the switch's `s` is the one it was taken with. A tool that moves a switch by its chainage
  without knowing the pin leaves a stale pin, and the switch goes by `s` again until it is pinned anew.
- A pin more than 25 m off its track does not hold, because the track was drawn anew there rather than reshaped.
  The switch then goes with the track by its chainage.
- Merges are not pinned: they stay at the end of their track.
- Each switch in the build's view gives the pin a save should hold, where the switch was built.
- The railway editor pins the drawing's switches after each full build of the drawing as it stands. The change is
  saved with the next edit, not on its own, so opening a project still saves nothing.
- The agent's railway tools pin the switches before they make a change. A change to a track's curves then leaves
  the switches on it where they were.
- A raw edit of the saved railway (`edit_project_data`) keeps the pins it is given, and the next tool or editor
  save pins what it left unpinned.

## Alternatives considered

| Option | Why not |
|--------|---------|
| Re-place switches by map position after each edit in the editor and tools | Raw data patches and any tool that forgets it still move switches; the engine would not know where a switch belongs |
| Store switches by position only | Every reader of `s` (the editor, the planner crates, the tools) would change at once, and old drawings would need converting |
| Warn when a save moves switches | Leaves the fixing to the planner, switch by switch |

## Consequences

- Switches stay put when a track's curves change. Old drawings keep working: a switch without a pin is placed by
  its chainage as before, and is pinned at the next save.
- A pinned switch's stored `s` can lag behind where it is built until the next save brings it up to date. Readers
  of the drawing that need the switch's place use the build, as they already did for its range (`s0`, `s1`).
- Switches that moved before this change keep their moved place. Putting them back is a data fix of its own.
