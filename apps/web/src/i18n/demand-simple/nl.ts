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
  "dzone2.none": "Nog geen zones: voer de lijnen uit in Sim Lab.",
};
