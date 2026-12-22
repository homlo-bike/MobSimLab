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
  "dzone2.none": "Brak stref: opublikuj linię.",
  "dem2.quickRun": "Szybkie obliczenie",
  "dem2.quickDone": "Szybkie obliczenie z {when}.",
  "dem2.quickNote":
    "Szybkie obliczenie na {zones} większych strefach, bez korzyści do oceny: przybliżona liczba pasażerów. Do liczby pasażerów projektu użyj pełnego obliczenia.",
  "dem2.quickTag": ", szybkie obliczenie",
};
