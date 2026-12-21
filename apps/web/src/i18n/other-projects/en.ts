/**
 * English messages of the other projects shown as read-only map layers (apps/web/src/workspace/OtherProjectsPanel.tsx,
 * OtherProjectLayers.tsx). Merged into each language's dictionary; every language has its own file next to this one.
 */
export const otherProjectsEn = {
  "otherProjects.tag": "Other project",
  "otherProjects.unnamed": "Other project",
  "otherProjects.add": "Show another project…",
  "otherProjects.pick": "Project to show",
  "otherProjects.choose": "Choose a project",
  "otherProjects.none": "No other projects you can open",
  "otherProjects.loading": "Loading your projects…",
  "otherProjects.pickHint":
    "Its network shows as a read-only layer for everyone in this project. It is a snapshot: changes made there show here once someone refreshes it.",
  "otherProjects.addThis": "Show it",
  "otherProjects.adding": "Taking a snapshot…",
  "otherProjects.close": "Close",
  "otherProjects.full": "At most {n} other projects can be shown.",
  "otherProjects.snapshot": "Snapshot of {date}:",
  "otherProjects.counts": "{lines}, {stops}, {stations}, {depots}.",
  "otherProjects.count.lines.one": "{count} line",
  "otherProjects.count.lines.other": "{count} lines",
  "otherProjects.count.stops.one": "{count} stop",
  "otherProjects.count.stops.other": "{count} stops",
  "otherProjects.count.stations.one": "{count} station",
  "otherProjects.count.stations.other": "{count} stations",
  "otherProjects.count.depots.one": "{count} depot",
  "otherProjects.count.depots.other": "{count} depots",
  "otherProjects.readOnly":
    "Read-only. Click a line, stop, station, depot or track to see what it is. New stops and stations snap to its stops and stations.",
  "otherProjects.pickPrivate": "Only people who can open that project see it; others see only its name.",
  "otherProjects.unavailable": "You can't open this project, so its layer isn't shown to you.",
  "otherProjects.show": "Show",
  "otherProjects.element.lines": "Lines",
  "otherProjects.element.stops": "Stops and stations",
  "otherProjects.element.depots": "Depots",
  "otherProjects.element.tracks": "Railway track",
  "otherProjects.refresh": "Refresh snapshot",
  "otherProjects.refreshing": "Refreshing…",
  "otherProjects.remove": "Remove",
  "otherProjects.failed": "Could not take a snapshot of {name}: {error}",
  "otherProjects.tooLarge":
    "The snapshots are too large to save with this project. Remove another project first.",
  "otherProjects.kind.line": "Line",
  "otherProjects.kind.stop": "Stop",
  "otherProjects.kind.station": "Station",
  "otherProjects.kind.depot": "Depot",
  "otherProjects.kind.track": "Track",
  "otherProjects.click.lines": "Lines: {lines}",
  "otherProjects.click.note": "Other project, read-only (snapshot of {date})",
} as const;

type OtherProjectsKey = keyof typeof otherProjectsEn;
type OtherProjectsPlural = OtherProjectsKey extends infer K
  ? K extends `${infer B}.other`
    ? B
    : never
  : never;
type OtherProjectsPluralForm = `${OtherProjectsPlural}.${"zero" | "one" | "two" | "few" | "many"}`;
/** A language's messages of the other projects: every key of the English ones but plural forms, which it picks. */
export type OtherProjectsMessages = Record<Exclude<OtherProjectsKey, OtherProjectsPluralForm>, string> &
  Partial<Record<OtherProjectsPluralForm, string>>;
