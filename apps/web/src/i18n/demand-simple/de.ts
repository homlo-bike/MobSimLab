import type { demandSimpleEn } from "./en";

/** de messages of the simplified demand model; see ./en.ts. */
export const demandSimpleDe: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "Übersicht",
  "dem2.riders": "Fahrgäste",
  "dem2.people": "Einwohner",
  "dem2.jobs": "Arbeitsplätze",
  "dem2.trips": "Wege pro Werktag",
  "dem2.quick": "Schnellschätzung",
  "dem2.fromRegions": "{count} Zonen nutzen Ihre Gebietswerte.",
  "dzone2.none": "Noch keine Zonen: Veröffentlichen Sie eine Linie.",
  "dem2.quickRun": "Schnelllauf",
  "dem2.quickDone": "Schnelllauf vom {when}.",
  "dem2.quickNote":
    "Ein Schnelllauf auf {zones} größeren Zonen, ohne den Nutzen für die Bewertung: ein grober Anhaltspunkt für die Fahrgäste. Für die Fahrgastzahlen des Projekts einen vollständigen Lauf verwenden.",
  "dem2.quickTag": ", Schnelllauf",
};
