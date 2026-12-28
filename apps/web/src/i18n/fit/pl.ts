import type { FitMessages } from "./en";

/** Fit report messages (pl). */
export const fitPl = {
  "tnav.demand.fit": "Dopasowanie modelu",
  "fit.title": "Dopasowanie modelu",
  "fit.intro":
    "Porównuje wsiadających w dzień roboczy z pełnej symulacji z obserwacjami. GEH poniżej 5 to dobre dopasowanie; wartości dobowe rozkłada się na {hours} godzin, bo GEH dotyczy przepływów godzinowych.",
  "fit.noRun": "Uruchom w Sim Lab pełną symulację z Pasażerami, aby porównać.",
  "fit.nothing": "Brak obserwacji. Wgraj obserwowane pomiary lub wpisz poniżej wsiadających na przystankach.",
  "fit.counts": "Obserwowane pomiary",
  "fit.stations": "Wpisani wsiadający",
  "fit.col.set": "Obserwacje",
  "fit.col.compared": "Porównane",
  "fit.col.geh": "GEH poniżej 5",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} z {total}",
  "fit.col.item": "Linia lub przystanek",
  "fit.col.observed": "Obserwowane",
  "fit.col.modelled": "Z modelu",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "Linia",
  "fit.kind.stop": "Przystanek",
  "fit.notInRun": "Brak w przebiegu",
  "fit.rows": "Każdy pomiar ({n})",
  "fit.rowsTyped": "Każdy przystanek ({n})",
  "fit.shares": "Podział zadań przewozowych",
  "fit.col.mode": "Środek transportu",
  "fit.mode.transit": "Transport publiczny",
  "fit.mode.car": "Samochód",
  "fit.mode.walk": "Pieszo",
  "fit.mode.cycle": "Rower",
  "fit.carKm": "Średnia podróż autem",
  "fit.upload": "Wgraj pomiary CSV",
  "fit.uploadHelp":
    "Kolumny kind (line lub stop), id (identyfikator lub nazwa) i wsiadający w dzień roboczy. Zastępuje wcześniej zapisane pomiary, a przebiegi w Sim Lab kalibrują się do nich.",
  "fit.remove": "Usuń pomiary",
} satisfies FitMessages;
