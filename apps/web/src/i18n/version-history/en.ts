/**
 * English messages of the project's version history (db/migrations/0046_drawing_versions.sql): the History panel,
 * a version previewed on the map, and the hold on a change that removes most of the railway. Merged into each
 * language's dictionary; every language has its own file next to this one.
 */
export const versionHistoryEn = {
  "history.title": "Version history",
  "history.kept":
    "Every save is kept: all of the last 24 hours, then one an hour for a week, then one a day for 90 days.",
  "history.part": "Part",
  "history.version": "Version {n}",
  "history.current": "Current",
  "history.agent": "{name} (agent)",
  "history.stations": "Stations: {n}",
  "history.tracks": "Tracks: {n}",
  "history.km": "Track km: {n}",
  "history.lines": "Lines: {n}",
  "history.restoredFrom": "Restored from version {n}",
  "history.preview": "Preview on map",
  "history.restore": "Restore",
  "history.restored": "Version {n} was restored as version {m}.",
  "history.clash": "Someone saved this part a moment ago. Try again.",
  "history.unsaved": "Your latest changes are still being saved. Try again in a moment.",
  "history.empty": "No versions are kept yet.",
  "history.more": "Show older versions",
  "history.previewing": "Showing version {n} from {when} on the map in purple. The project is not changed.",
  "history.back": "Back to history",
  "history.closePreview": "Close preview",
  "history.bigRemoval":
    "This change removes {removed} of the railway's {total} stations, tracks and switches. It is not saved until you choose.",
  "history.saveAnyway": "Save anyway",
  "history.deleteOlder": "Delete older versions",
  "history.deleteOlderAsk": "Delete every version except the current one? This cannot be undone.",
  "history.deletedOlder": "{n} older versions were deleted.",
};

/** A language's version history messages: every key of the English ones. */
export type VersionHistoryMessages = Record<keyof typeof versionHistoryEn, string>;
