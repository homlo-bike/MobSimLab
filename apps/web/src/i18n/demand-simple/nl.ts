import type { demandSimpleEn } from "./en";

/** nl messages of the simplified demand model; see ./en.ts. */
export const demandSimpleNl: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "Overzicht",
  "dem2.riders": "Reizigers",
  "dem2.people": "Inwoners",
  "dem2.jobs": "Banen",
  "dem2.trips": "Verplaatsingen per werkdag",
  "dem2.quick": "Snelle schatting",
  "dem2.fromRegions": "{count} zones gebruiken uw gebiedswaarden.",
  "dzone2.none": "Nog geen zones: publiceer een lijn.",
  "dem2.quickRun": "Snelle run",
  "dem2.quickDone": "Snelle run van {when}.",
  "dem2.quickNote":
    "Een snelle run op {zones} grotere zones, zonder de baten voor de beoordeling: een ruwe indicatie van de reizigers. Gebruik een volledige run voor de reizigersaantallen van het project.",
  "dem2.quickTag": ", snelle run",
};
