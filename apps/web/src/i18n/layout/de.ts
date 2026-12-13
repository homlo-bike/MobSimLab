import type { layoutEn } from "./en";

/** de messages of the reworked project layout; see ./en.ts. */
export const layoutDe: Record<keyof typeof layoutEn, string> = {
  "layout.story": "Story-Modus",
  "layout.storyExit": "Story-Modus verlassen",
  "layout.street.create": "Linie erstellen",
  "layout.street.close": "Linie schließen",
  "layout.rail.split": "Gleis teilen",
  "layout.rail.join": "Gleise verbinden",
  "layout.rail.selectFirst": "Select a track first",
  "layout.rail.hint.split": "Klicken Sie auf das ausgewählte Gleis dort, wo es geteilt werden soll.",
  "layout.rail.joined": "Die Gleise sind zu Gleis {a} verbunden.",
  "layout.rail.changeoverOnEnd":
    "Ein Systemwechsel liegt an einem Gleisende: Klicken Sie auf das Ende eines Gleises.",
  "layout.setup.latchHint":
    "Klicken Sie auf Straßen oder Knoten, um sie auszuwählen; ein weiterer Klick nimmt sie wieder heraus.",
  "layout.reg.searchButton": "Suchen",
  "layout.reg.searching": "Suche nach „{query}“ …",
  "layout.acc.osmTitle": "Orte aus OpenStreetMap",
  "layout.acc.osmHint": "Wählen Sie, welche Arten von Orten als Gelegenheiten zählen.",
  "layout.acc.pointsTitle": "Ihre Punkte auf der Karte",
  "layout.acc.pointsHint":
    "Fügen Sie Orte hinzu, die die Kartendaten nicht haben, etwa eine Klinik, eine Schule oder einen großen Arbeitgeber, mit ihrer Art.",
  "layout.acc.addPoint": "Zielpunkt hinzufügen",
  "layout.acc.placing": "Klicken Sie auf die Karte, wo der Ort liegt (Esc zum Beenden)",
  "layout.acc.newPoint": "Neuer Zielpunkt",
  "layout.acc.category": "Art",
  "layout.acc.description": "Beschreibung",
  "layout.acc.savePoint": "Punkt hinzufügen",
  "layout.acc.removePoint": "{name} entfernen",
  "layout.acc.cat.health": "Gesundheit",
  "layout.acc.cat.education": "Bildung",
  "layout.acc.cat.work": "Arbeit",
  "layout.acc.cat.shopping": "Einkaufen",
  "layout.acc.cat.leisure": "Freizeit",
  "layout.acc.cat.other": "Sonstiges",
};
