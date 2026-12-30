# 10 — Collaboration and project storage

## 1. Collaboration architecture (ADR-0027)

### 1.1 Sharing model

| Visibility | Who can see | Who can edit |
|------------|-------------|--------------|
| Private | Project members only | Members with Editor/Owner role |
| Shared | Named users and IdP groups with a project role | Editors/Owners |
| Public | Everyone signed in to the instance, read-only. Visitors who are not signed in never see projects (product owner decision, 2026-11-16). | Editors/Owners only |

**Public projects (v1).** `project.project.visibility` is `private` or `public` (migration 0013); Private and Shared differ only in whether the Owner added people. Only the Owner changes it, with `PUT /api/projects/:id/visibility` `{ visibility, licenceAccepted }`. Making a project public first shows the Owner the ODbL notice for OpenStreetMap-derived data (C-12) and asks them to confirm that everything else in the project may be shared too; the API refuses without `licenceAccepted: true`. The change is audited as `project.visibility_changed`. `GET /api/projects?public=true` lists the public projects the caller is not a member of, for the "Public projects" shelf on the projects home. People who reach a project only because it is public get the Viewer role and cannot duplicate it, save it as a .mslab file or see its members. Public replaced the earlier view-only link; projects that had the link on became private. The project header shows a "Public" tag with the OpenStreetMap notice.

### 1.2 Concurrent editing

v1 does **not** use real-time co-editing of the same object (CRDT/OT). Reasons: geometry edits on a network graph have strong invariants (connectivity, switch legs, platform edges) that CRDT merges can silently break; most planning teams work on different scenarios or areas.

Instead:

- **Optimistic locking:** every write carries the object's `version`. Conflicts return HTTP 409 with the current object; the UI shows a merge dialog (keep mine / keep theirs / field-by-field).
- **Presence:** the WebSocket shows who is in the project, which tab, and which object they have selected (coloured outlines on the map). Built in v1, see *Presence and live changes* below.
- **Soft locks:** selecting an object for editing shows "being edited by X" to others (advisory, expires after 2 min idle).
- **Change feed:** committed changes are broadcast to all viewers of the project/scenario so maps update live. Built in v1 for drawings.
- **Scenarios as branches:** each team member can work in their own scenario; differences are shown as a diff layer and list; changes can be cherry-picked into another scenario or promoted to base.
- **Comments and mentions:** threads on any object or map location; mentions notify (in-app; e-mail optional via SMTP config).

**Drawings (v1).** Until the network is stored object by object, what the editors draw is saved as one JSON document per project and kind in `project.drawing` (migration 0005): `street-lines`, `railway` and `street-setups` (GIS tab). `GET /api/projects/:id/drawings` returns them all; `PUT /api/projects/:id/drawings/:kind` with `{ doc, baseVersion }` replaces one and returns the new `version`, or 409 with the current drawing when `baseVersion` is stale. The web app saves 0.8 s after the last change, one save per kind at a time, retries lost connections with back-off, and on 409 shows a banner to keep one's own drawing or take the other one. Owners and Editors write; everyone who can read the project reads. The API checks each kind's outline (apps/api/src/projects/drawings.ts) and a size limit of 8 MB; saves are audited as `project.drawing_saved` with versions and size but not the document. Saving the `preferences` drawing also records each project value it changes (09 §1.5) as `project.value_changed` (old and new value, null when the library's applies, and the reason from the document's `reasons`), or `project.value_reason` when only a reason was given; `GET /api/projects/:id/value-history` (optional `id`, `before`, `limit`) lists them newest first with who and when, for everyone who can read the project. Duplicating a project copies its drawings and its finished map data imports: the `geo.import` rows with the features and elevation tiles each brought, and the OpenStreetMap extract on disk. Drawings that name an import (taken-over railways) point at its copy. A new editor adds a kind there and in `apps/web/src/projects/drawings.ts`.

**Presence and live changes (v1).** One WebSocket per browser window, with Socket.IO through the NestJS gateway (`apps/api/src/collab/live.gateway.ts`) at `/api/live`, so a reverse proxy that passes `/api` with WebSocket upgrades passes it too (the nginx example in docs/user/reverse-proxy.md does). A connection needs the session cookie and the instance's own `Origin` (a page on another site cannot open one with the person's cookie); the window then `join`s the project it shows, which needs read access as opening it does. Both are checked again every five minutes, and an Owner removing someone closes that person's windows at once. Each project is a Socket.IO room. A window sends `where` (tab, the tool or view in it, the selected object by the type and id comments use, and its outline as GeoJSON of at most 48 kB, geometry only); the others get `peer` (with the person's name and picture version) and `left`. After every drawing save the API sends `saved` (kind, version, who, when) to the project's room; the windows load that kind (`GET /api/projects/:id/drawings?kind=`) when they have no change of their own waiting for it, and the tool showing it opens again from it. With a change of its own waiting, the window's next save is refused and the person chooses, as before; a tool in the middle of a change (a track half drawn, a drag) holds the new version until it is done. Undo steps of a drawing someone else changed are dropped, so undo never takes back their work. Choosing Use theirs after a clash drops them too. `join` also answers with the version of each saved drawing, so a window whose connection was down loads what was saved meanwhile. Unsaved changes kept on the device belong to the account that made them and come back only for it. The web app shows the others in the project's top bar: three overlapping profile pictures (initials without one), each ringed in the person's colour, then "+N"; a click lists everyone with where they are. What they have selected is outlined on the map in their colour with their name. A person with two windows shows once. When someone else's save loads in a window, the green save check mark beside the project name pulses for a few seconds in that person's colour; its tooltip says who saved what. `GET /api/projects/:id/people/:userId/picture` serves the picture of a member, or of someone who has the project open now, to those who may read the project. Not built: soft locks, live cursors, following someone's view, mentions. The rooms live in the API process: with more than one API server, Socket.IO's Redis adapter would be needed.

**Comments (v1).** Comments live in `collab.comment` (migration 0016), one row per comment, pointing at its object by `(object_type, object_id)`: railway `station`, `track`, `switch` and `signal` (the planner's own signals; generated ones change ids when the design changes), `street-line`, `service-line` and `depot`, by the ids the editors give them. Street lines carry an `id` since this change; lines saved before get one the next time an Owner or Editor opens the project. A thread is a first comment and its replies, one level deep; the first comment carries whether the thread is resolved. `GET /api/projects/:id/comments` lists them all; `POST` adds a thread or a reply (`parentId`), `PATCH /:commentId` changes one's own text, `PUT /:commentId/resolved` resolves or reopens a thread, `DELETE /:commentId` removes a comment with its replies. Everyone who can read the project reads; Owners, Editors and Commenters write (project action `comment`); authors edit and delete their own comments and Owners delete any. Text is plain (at most 4,000 characters) and shown as text, never as HTML. Every change is audited as `comment.added`, `comment.edited`, `comment.resolved`, `comment.reopened` or `comment.deleted` with the object and text length but not the text. The web app loads comments when a project opens and again when the window gets focus; mentions and live updates are not built yet. Duplicating a project does not copy its comments.

**Notices of new comments.** The bell in a project's top bar also lists new comments and replies on the projects the person is a member of: written by someone else in the last 30 days, after they joined, on a project that is neither archived nor in the bin, and not yet read. `GET /api/comments/new` returns up to 50, newest first, with the total; `POST /api/comments/read` marks `{ ids }` or `{ all: true }` as read in `collab.comment_read` (migration 0026). Opening a notice goes to the object's comments in its project (the comment dialog) and marks that object's new comments read. The web app asks again when the window gets focus and every two minutes; there is no e-mail.

### 1.3 Change history

Because every write is audited (04 §3.4), each object has a full history view and **undo** for the user's own recent changes (implemented as compensating writes, also audited). Project-level "restore to point in time" creates a new scenario from the audit log state at that time.

## 2. Project storage architecture

### 2.1 Where data lives

| Data | Store |
|------|-------|
| Project metadata, network, service, fleet, scenarios, assumptions, sources | PostgreSQL |
| Imported reference data (OSM, rasters) | PostgreSQL (`geo`), shared per project area hash to avoid duplication across projects of the same area |
| Uploaded originals (GTFS zip, GeoTIFF, CSV) | `/data/projects/<projectId>/uploads/` with SHA-256 name, metadata in DB |
| Custom vehicles | DB (`fleet.vehicle_type`, origin=project) + included in export |
| Run outputs | `/data/projects/<projectId>/runs/<runId>/` (Parquet/Arrow + manifest) |
| Caches (HTTP, tiles) | `/data/cache/` — disposable |
| Logs | `/data/logs/` + DB (WARN+) |

Housekeeping (`apps/api/src/projects/upkeep.ts`, hourly): a project moved to the bin is removed for good after 30 days, with everything that belongs to it in the database and its folder of OpenStreetMap extracts; sign-in sessions that ended more than a day ago are deleted; drawing versions older than 90 days are deleted, except a part's current version (ADR-0052). The agents chat keeps its messages as long as the project's Owners chose (`apps/api/src/agents/chat-retention.ts`).

### 2.2 Project file format `.mslab` (ADR-0021)

A ZIP container, versioned, readable with standard tools:

```text
project.mslab
├── manifest.json            format version, app version, project id and name, date, what is included,
│                            SHA-256 and size of every other file
├── project.json             name, description, area, modes (format 1.3: areaPolygons)
├── plugins.json             plugins switched on or off for the project (bundled, or installed with a version)
├── data/<kind>.json         one saved drawing per tool (railway, street-lines, depots, preferences, scenarios, …):
│                            kind, schema version, document as the tool saves it (geometry in EPSG:4326)
├── runs/<runId>/            optional: finished simulation runs (run.json, network.txt, lines.txt,
│                            replay.json.gz for road runs)
├── map/                     optional, format 1.1: map data of the project area for the static viewer
│                            (area.json, OSM tiles per kind <kind>/<x>-<y>.xml|json, water.json,
│                            population.json, reference.json; since 1.4 the tiles of each kind are one
│                            PMTiles archive <kind>.pmtiles); ignored when the file is opened
└── ATTRIBUTION.md           generated: contents and the sources the project refers to
```

Format 1.0.0 (2026-11-16) has no custom vehicles, attachments, sources registry or signatures yet, because
projects cannot hold them; they come as a later minor version (`vehicles/<mode>/*.json`, `attachments/`,
`sources.json`, `signatures/`).

Format 1.1.0 adds the optional `map/` folder (`includes.map` in the manifest), written only when the person
ticks "Include map data" for the static viewer (docs/user/static-viewer.md). Files without it are still saved
as 1.0.0, so older readers open them.

Format 1.2.0 adds `results/<kind>.json`: the results the project's tools worked out (noise map, walk coverage,
stop spacing, benefit access, cost quantities, scenario figures, the last capacity test), each with the
fingerprint of its inputs and when it was worked out (`project.result`, apps/api/src/projects/results.ts).
They are always written when the project has any, so an opened file shows them without working them out
again, and marks a result out of date when its inputs no longer match. Files without results are saved as
1.1.0 or 1.0.0 as before.

Format 1.4.0 keeps the map data's tiles in one PMTiles 3 archive per kind (`map/<kind>.pmtiles`, gzipped tiles
as the street network API serves them, empty tiles left out, `area.json` `layout: "archive"`), so a large area
no longer meets the ZIP's 5,000-file limit and the static viewer reads only the tiles it needs by byte range.
Only files with map data are saved as 1.4.0; the others keep the oldest version that holds them.

- JSON Schemas for every file are published, so other tools can read and write `.mslab`.
- **Import** always creates a new project owned by the person who opens it, with new ids. It runs in the sandboxed tool-runner (`apps/api/src/tool-runner`) with ZIP limits (200 MB file, 5000 entries, 70 MB per file, 512 MB unpacked, compression ratio), checks the checksums and every file against its schema, and applies forward migrations (`apps/api/src/mslab/migrations.mts`); the API then checks every drawing again against the editor's outline. Drawings of tools or plugins this instance lacks are left out and listed.
- Reference data (OSM, rasters) is **not** included by default (size, and it can be re-imported); the manifest records what was used (source, timestamp, bbox) so it can be rebuilt. Optional "full export" includes it.

### 2.3 Other import/export formats

| Format | Import | Export |
|--------|--------|--------|
| GTFS (schedule) | Yes (validated with MobilityData validator) | Yes (validated before download) |
| GTFS-Flex / GTFS-Realtime | No (v1) | No |
| GBFS | Read via provider | — |
| GeoJSON / GeoPackage | Layers, zones, alignments | Any layer |
| SUMO network/routes | — | Yes (for expert users) |
| RailJSON (OSRD-style) | Planned (S) | Yes (for validation against OSRD) |
| OC4IDS | Cost/project data | Project cost data |
| OMX | Demand matrices | Demand matrices |
| CSV / XLSX | Tables (stops, costs) | Tables, timetables, appraisal |
| SVG / PDF / PNG | — | Maps, schematics, reports |
| NeTEx | — | Candidate for later |

### 2.4 Quotas and retention

Per-project quotas (storage, number of runs kept) configurable by admins. Old runs can be archived (KPIs kept, trajectories deleted) — an explicit, audited action, never automatic unless the admin sets a retention policy.
