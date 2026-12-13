import type { prefsPagesEn } from "./en";

/** pl messages of Project preferences pages; see ./en.ts. */
export const prefsPagesPl: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "Import i eksport",
  "prefs.spareTitle": "Pojazdy rezerwowe",
  "prefs.spareIntro":
    "Pojazdy utrzymywane w rezerwie ponad te w ruchu w szczycie, jako ich udział, dla każdego rodzaju transportu. Tabor w Tabele → Rozkłady jazdy je uwzględnia.",
  "tt.tbl.blocksText":
    "Każdy blok to dzień jednego pojazdu (jednego pociągu na kolei): wyjazd z zajezdni, kolejne kursy z postojem na każdej pętli i zjazd. Tabor to jeden pojazd na blok plus pojazdy rezerwowe ustawione w preferencjach projektu.",
  "ben.variablesShow": "Pokaż zmienne",
  "ben.variablesTitle": "Zmienne formuł",
};
