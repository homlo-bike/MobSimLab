import type { FitMessages } from "./en";

/** Fit report messages (pl). */
export const fitPl = {
  "tnav.demand.fit": "Dopasowanie modelu",
  "fit.title": "Dopasowanie modelu",
  "fit.intro":
    "Porównuje wsiadających w dzień roboczy z pełnej symulacji z obserwacjami. GEH poniżej 5 to dobre dopasowanie; wartości dobowe rozkłada się na {hours} godzin, bo GEH dotyczy przepływów godzinowych.",
  "fit.noRun": "Uruchom w Sim Lab pełną symulację z Pasażerami, aby porównać.",
  "fit.nothing": "Brak obserwacji. Wpisz poniżej wsiadających na przystankach.",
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
  "fit.typedHelp": "Przebiegi Sim Lab kalibrują się do wsiadających wpisanych dla przystanków.",
  "fit.remove": "Usuń pomiary",
  "fit.removeConfirm":
    "Usunąć wszystkie {count} zaimportowane pomiary? Tylko agent AI może je zaimportować ponownie.",
} satisfies FitMessages;
