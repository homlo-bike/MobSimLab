# Visual review after each update

A short look over every tab after each update of a MobSimLab instance (Webtop or server), for what the automated
tests cannot judge: does it look right? Takes about 15 minutes. Use a project with rail and street lines (the
Damascus example in `examples/projects`, or your own).

Do it twice: once on a computer in light mode, once on a phone (or a narrow window) in dark mode. Note each
problem with the tab, a screenshot and what you expected.

## Every tab

- [ ] Nothing overlaps or is cut off: panels, buttons, tables, the map's controls and its attribution line.
- [ ] Text is readable: no light text on a light background in dark mode, no untranslated keys such as
      `capacity.title`, no `NaN`, `undefined` or `[object Object]`.
- [ ] Switching tabs keeps the map where it was, and the page does not jump or flicker.

## Map tabs (Simulator, Create, GIS)

- [ ] The project opens on its lines, not on Europe.
- [ ] Map layers → Always show: tick Service lines, Tracks and Stations. **Service lines follow the track**
      through curves, switches and turnouts, station to station. A straight line cutting across between two
      stations is a bug.
- [ ] Street lines follow the streets. A straight line between two stops means a leg was not routed.
- [ ] Stations and stops sit on their track or street, not beside it.
- [ ] Zoom in on a junction and a terminus: the drawing stays clean (no gaps, no stray segments).

## Simulator: vehicles moving (system test replay and road run replay)

Run the test of the morning peak and play the replay at normal speed, then at the fastest speed.

- [ ] Every train stays on its track and every bus on its street, also on curves and at corners. A vehicle
      that cuts across a curve or a corner is a bug.
- [ ] Nothing jumps: no vehicle disappears and reappears further on, also at a terminus where a train reverses.
- [ ] Speeds look plausible: trains slow for curves, stations and switches; buses stop at their stops.
- [ ] No two trains on top of each other, and no two vehicles passing through each other on one track or lane.
- [ ] Vehicles start at their depot or first stop and go back at the end.

## Schematic

- [ ] Every line is there with its colour; labels do not overlap lines or each other.
- [ ] SVG, PNG and print export look like the screen.

## Tables

- [ ] Numbers fit their columns; units are shown; no empty table without a note saying why.
- [ ] Charts have axes, labels and a legend in both light and dark mode.

## Preferences

- [ ] Every section opens; values and their sources show; nothing is cut off on a phone.

## What the automated tests already cover

CI compares screenshots of every main tab, light and dark, desktop and phone (`apps/web/e2e`), and checks that
lines and vehicles follow their tracks and streets at their speed without jumps or collisions
(`apps/web/test/movementChecks.test.ts`, `worker/tests/movement.py`). This review is for what those cannot
see: whether something looks right in a project they do not know.
