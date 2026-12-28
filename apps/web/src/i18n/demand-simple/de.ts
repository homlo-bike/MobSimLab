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
  "dzone2.none": "Noch keine Zonen: Führen Sie die Linien in Sim Lab aus.",
};
