# ADR-0052: Version history of a project's saved parts

- Status: Accepted
- Date: 2026-12-16
- Deciders: product owner
- Related: ADR-0027, ADR-0035

## Context

Each save of a project's part (`project.drawing`: the railway, the street lines, the preferences and the rest)
replaced the document and only counted its version up (optimistic locking, ADR-0027). Nothing kept the content
before a save, so a railway emptied by mistake in the browser could only come back from copies outside the app.
Undo worked only in the open tab, and undoing an agent's session (ADR-0035) only for what agents saved. The product
owner asked (2026-12-16) for a version history that every save feeds, with a panel to look at and restore versions,
and for a save that removes most of the railway to ask first.

## Decision

Every save of a part keeps the saved document in `project.drawing_version` (migration 0046) with its version, who
saved it, the agent when one saved it for its person, the version it restored if it was a restore, and counts to
compare versions by (railway: stations, tracks, switches and km of track; street lines: lines). A part saved
before the history began, copied or imported has its current version added the first time it is saved again, and
is listed at its current version until then. A part taken away and saved again goes on counting from its history.

Versions are thinned when the part is saved: every version of the last 24 hours stays, then the last one of each
hour for a week, then the last one of each day for 90 days. The hourly housekeeping (`apps/api/src/projects/upkeep.ts`)
also deletes versions older than 90 days in batches, for parts that are not saved again. The current version always
stays. Postgres compresses the stored documents (TOAST).

The workspace's History button opens the panel: for each part (the railway first), its versions newest first with
when, who and the counts with their change from the version before. A railway version can be previewed on the map
(its track through the corner points and its stations, drawn by the API) without changing the project. Restoring
a version saves its document again as a new version, with the same version check as any save, so a restore can be
undone by restoring the version before it. Anyone who can read the project sees the history; Owners and Editors
restore. Owners can delete a part's older versions at once, keeping only the current one (logged as
`project.versions_deleted`).

In the browser, a railway change that removes more than half of the saved railway's stations, tracks and switches
(and at least 5 of them) is held before it is saved, with a notice in the message console to save it anyway or
undo it. Agents' saves are not held: their person can undo them (ADR-0035) or restore a version.

## Alternatives considered

- Keeping only the document a save replaces: saves storing one copy of the current version, but the author, agent
  and counts of a version would then have to be kept on `project.drawing` as well. One row per saved version is
  simpler to list and thin.
- A refusal on the server for saves that remove most of the railway: it cannot ask the person, and agents and
  imports make such changes on purpose; the history makes them reversible instead.

## Consequences

The database grows with the number of saves of the last day (the browser saves a moment after each change), then
by about 24 versions a part for each day of the last week and one a day after that, up to 90 days.
