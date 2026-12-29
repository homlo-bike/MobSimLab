import type { scenariosUiEn } from "./en";

/** de messages of project scenarios; see ./en.ts. */
export const scenariosUiDe: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Standard",
  "scn2.title": "Szenarien",
  "scn2.intro":
    "Jedes Objekt gehört zu einem oder mehreren Szenarien. Die Karte zeigt das unter Kartenebenen gewählte Szenario.",
  "scn2.nameOf": "Name von {name}",
  "scn2.up": "Nach oben",
  "scn2.down": "Nach unten",
  "scn2.archive": "Archivieren",
  "scn2.unarchive": "Wiederherstellen",
  "scn2.archived": "Archiviert",
  "scn2.deleteConfirm": "{name} löschen? Objekte nur in diesem Szenario werden mitgelöscht.",
  "scn2.deleteYes": "Löschen",
  "scn2.lastOne": "Letztes Szenario",
  "scn2.new": "Neues Szenario",
  "scn2.copyFrom": "Objekte kopieren aus",
  "scn2.copyNone": "Keine",
  "scn2.add": "Szenario hinzufügen",
  "scn2.field": "Szenarien",
  "scn2.mapLabel": "Szenario",
  "scn2.compareIntro": "Kennzahlen je Szenario. Szenarien verwalten Sie in den Projekteinstellungen.",
  "scn2.shownTag": "Auf der Karte",
  "scn2.vsShown": "{change} ggü. {name}",
  "scn2.runOf": "Lauf vom {when}",
  "scn2.runOlder": "Lauf vom {when} (nicht der neueste)",
  "scn2.noRun": "Noch kein Lauf",
  "scn2.runStale": "Veraltet",
  "scn2.run": "Ausführen",
  "scn2.runName": "{name} ausführen",
  "scn2.runNote": "Ausführen öffnet Sim Lab mit diesem Szenario auf der Karte.",
};
