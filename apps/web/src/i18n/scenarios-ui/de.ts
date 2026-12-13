import type { scenariosUiEn } from "./en";

/** de messages of project scenarios; see ./en.ts. */
export const scenariosUiDe: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Standard",
  "scn2.title": "Szenarien",
  "scn2.intro":
    "Jedes Szenario ist eine Stufe des Projekts. Jedes Objekt gehört zu einem oder mehreren Szenarien, angekreuzt in seinen Einstellungen, sodass nichts doppelt gezeichnet wird. Karte, Werkzeuge und Tabellen zeigen das unter Kartenebenen gewählte Szenario, und neue Objekte kommen in dieses.",
  "scn2.nameOf": "Name von {name}",
  "scn2.up": "{name} nach oben",
  "scn2.down": "{name} nach unten",
  "scn2.archive": "Archivieren",
  "scn2.unarchive": "Wiederherstellen",
  "scn2.archived": "archiviert",
  "scn2.deleteConfirm": "{name} löschen? Objekte, die nur dazu gehören, werden ebenfalls gelöscht.",
  "scn2.deleteYes": "Löschen",
  "scn2.lastOne": "Ein Projekt behält mindestens ein Szenario.",
  "scn2.new": "Neues Szenario",
  "scn2.copyFrom": "Beginnen mit den Objekten von",
  "scn2.copyNone": "Keine Objekte",
  "scn2.add": "Szenario hinzufügen",
  "scn2.field": "Szenarien",
  "scn2.mapLabel": "Szenario",
  "scn2.compareIntro":
    "Die Kennzahlen jedes Szenarios, berechnet aus den Objekten, die dazu gehören. Szenarien erstellen und verwalten Sie in den Projekteinstellungen → Szenarien.",
  "scn2.shownTag": "auf der Karte",
  "scn2.vsShown": "{change} ggü. {name}",
};
