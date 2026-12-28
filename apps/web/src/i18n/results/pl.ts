import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (pl). */
export const resultsPl = {
  "results.saved": "Zapisano z projektem.",
  "results.savedAt": "Zapisano z projektem, obliczono {when}.",
  "results.stale": "Nieaktualne: od obliczenia zmieniło się coś, od czego to zależy.",
  "results.staleAt": "Nieaktualne: od obliczenia {when} zmieniło się coś, od czego to zależy.",
  "results.recalculate": "Przelicz ponownie",
  "results.recalculating": "Przeliczanie…",
  "results.saveFailed": "Nie udało się zapisać z projektem: {error}",
  "results.noRun":
    "Brak jeszcze pełnej symulacji dla {scenario}: liczba pasażerów pochodzi z szacunków formułowych, dopóki jakaś nie zostanie uruchomiona.",
  "results.openSimLab": "Otwórz Sim Lab",
  "results.fromRun": "Liczba pasażerów z pełnej symulacji z {when}.",
  "results.fromOlderRun": "Pasażerowie z pełnej symulacji z {when}, wybranej w Sim Lab (nie najnowszej).",
  "results.changedSinceRun":
    "Projekt zmienił się od pełnej symulacji z {when}: uruchom ją ponownie w Sim Lab, aby zaktualizować tabele.",
  "results.calculating": "Obliczanie",
  "results.step.railway": "Budowanie kolei",
  "results.step.service": "Planowanie kursów w dni robocze",
  "results.step.timetable": "Planowanie rozkładu jazdy: {day}",
  "results.step.timetables": "Planowanie rozkładów jazdy",
  "results.step.costs": "Obliczanie ilości do kosztów",
  "results.step.benefits": "Obliczanie czasów podróży do korzyści",
  "results.timeLeft": "pozostało około {time}",
  "results.sec": "{n} s",
  "results.min": "{n} min",
  "results.waitingMapData": "Oczekiwanie na dane mapy z OpenStreetMap",
  "results.done": "Gotowe",
  "results.staleBar":
    "Tabele, koszty, rozkłady jazdy i schemat są nieaktualne: projekt zmienił się od czasu obliczenia.",
  "results.notCalculated": "Jeszcze nie obliczono: z tej kolei nic jeszcze nie obliczono.",
  "results.notCalculatedRun":
    "Jeszcze nie obliczono: z tej kolei nic jeszcze nie obliczono. Uruchom w Sim Lab, aby to obliczyć.",
  "results.staleBarRun":
    "Tabele, koszty, rozkłady jazdy i schemat są nieaktualne: projekt zmienił się od czasu obliczenia. Uruchom w Sim Lab, aby je zaktualizować.",
} satisfies ResultsMessages;
