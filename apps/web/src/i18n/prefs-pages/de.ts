import type { prefsPagesEn } from "./en";

/** de messages of Project preferences pages; see ./en.ts. */
export const prefsPagesDe: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "Import und Export",
  "prefs.spareTitle": "Reservefahrzeuge",
  "prefs.spareIntro":
    "Fahrzeuge, die zusätzlich zu denen im Spitzenbetrieb in Reserve gehalten werden, als Anteil davon, je Verkehrsmittel. Die Flotte unter Tabellen → Fahrpläne zählt sie mit.",
  "tt.tbl.blocksText":
    "Jeder Umlauf ist der Tag eines Fahrzeugs (eines Zuges bei der Bahn): die Ausfahrt aus dem Depot, seine Fahrten nacheinander mit der Wendezeit an jedem Ende und die Einfahrt. Die Flotte ist ein Fahrzeug je Umlauf plus die in den Projekteinstellungen festgelegten Reservefahrzeuge.",
  "ben.variablesShow": "Variablen anzeigen",
  "ben.variablesTitle": "Variablen der Formeln",
};
