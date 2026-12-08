# Other projects as map layers

A project can show the networks of your other projects on its map, read-only. For example, while you place the
bus and tram stops of a Damascus project, the stations of a Syria rail project show where the regional trains
stop.

## Show another project

Open **Map layers** on the map and choose **Show another project…** under the list. The list offers every other
project you can open, whatever your role in it (Owner, Editor, Commenter or Viewer). Pick one and choose
**Show it**. MobSimLab takes a snapshot of that project's network and shows it as a row of its own in the layer
list, under this project's own elements. At most 10 other projects can be shown.

Only the Owner and Editors of this project add, change and remove the other projects. The layers are saved with
the project, so every member sees them, also members who cannot open the other project themselves.

## What each layer shows

Open a layer's settings with the arrow at the end of its row. Under **Show**, switch on or off what the layer
draws:

- **Lines**: street lines, rail service lines, cable cars and ferries, dashed in their line colours;
- **Stops and stations**: stops as small rings in their line colour, stations as larger white dots, and
  platforms once zoomed in;
- **Depots**: depot outlines, dashed;
- **Railway track**: the drawn tracks, dashed.

Like every row of the list, a layer can be switched off, faded with its opacity, and dragged up or down. Those
choices are yours alone; the elements shown are the project's.

## Read-only

Nothing in another project's layer can be selected, moved or changed here. Click a line, stop, station, depot
or track to see what it is and which project it belongs to; a stop served by several lines names them all.

New stops and stations snap to the stops and stations shown: place one within about 12 pixels of one of them,
in the street line tool, the railway tool (stations) or the cable car and ferry tools, and it goes exactly onto
it. A street line's stop dragged close to one snaps too. Switch the layer or its stops and stations off to
place freely.

## Snapshots

Each layer is a snapshot of the other project when it was taken, saved within this project and in its
[.mslab file](project-files.md). Changes made in the other project do not show here until someone refreshes
it: open the layer's settings and choose **Refresh snapshot**. The settings say when the snapshot was taken and
how many lines, stops, stations and depots it holds. If the other project can no longer be opened (it was
deleted, or you lost access), refreshing says so and the old snapshot stays. **Remove** takes the layer away.
