import type { demandSimpleEn } from "./en";

/** pl messages of the simplified demand model; see ./en.ts. */
export const demandSimplePl: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "Podsumowanie",
  "dem2.riders": "Pasażerowie",
  "dem2.people": "Mieszkańcy",
  "dem2.jobs": "Miejsca pracy",
  "dem2.trips": "Podróże w dzień roboczy",
  "dem2.quick": "Szybki szacunek",
  "dem2.fromRegions": "{count} stref używa wartości Twoich regionów.",
  "dzone2.none": "Brak stref: uruchom linie w Sim Lab.",
};
