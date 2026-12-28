import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (de). */
export const resultsDe = {
  "results.saved": "Mit dem Projekt gespeichert.",
  "results.savedAt": "Mit dem Projekt gespeichert, berechnet am {when}.",
  "results.stale": "Veraltet: Etwas, wovon es abhängt, hat sich seit der Berechnung geändert.",
  "results.staleAt": "Veraltet: Etwas, wovon es abhängt, hat sich seit der Berechnung am {when} geändert.",
  "results.recalculate": "Neu berechnen",
  "results.recalculating": "Wird neu berechnet…",
  "results.saveFailed": "Konnte nicht mit dem Projekt gespeichert werden: {error}",
  "results.noRun":
    "Noch keine vollständige Simulation von {scenario}: Die Fahrgastzahlen kommen aus den Formelschätzungen, bis eine gelaufen ist.",
  "results.openSimLab": "Sim Lab öffnen",
  "results.fromRun": "Fahrgastzahlen aus der vollständigen Simulation vom {when}.",
  "results.fromOlderRun":
    "Fahrgastzahlen aus der vollständigen Simulation vom {when}, in Sim Lab gewählt (nicht die neueste).",
  "results.changedSinceRun":
    "Das Projekt hat sich seit der vollständigen Simulation vom {when} geändert: Starten Sie sie in Sim Lab erneut, um die Tabellen zu aktualisieren.",
  "results.calculating": "Berechnung",
  "results.step.railway": "Bahn wird aufgebaut",
  "results.step.service": "Werktagsbetrieb wird geplant",
  "results.step.timetable": "Fahrplan wird geplant: {day}",
  "results.step.timetables": "Fahrpläne werden geplant",
  "results.step.costs": "Mengen für die Kosten werden berechnet",
  "results.step.benefits": "Reisezeiten für den Nutzen werden berechnet",
  "results.timeLeft": "noch etwa {time}",
  "results.sec": "{n} s",
  "results.min": "{n} min",
  "results.waitingMapData": "Warten auf Kartendaten von OpenStreetMap",
  "results.done": "Fertig",
  "results.staleBar":
    "Tabellen, Kosten, Fahrpläne und Schema sind veraltet: Das Projekt wurde seit der Berechnung geändert.",
  "results.notCalculated": "Noch nicht berechnet: Aus dieser Bahn wurde noch nichts berechnet.",
  "results.notCalculatedRun":
    "Noch nicht berechnet: Aus dieser Bahn wurde noch nichts berechnet. Führen Sie es in Sim Lab aus, um es zu berechnen.",
  "results.staleBarRun":
    "Tabellen, Kosten, Fahrpläne und Schema sind veraltet: Das Projekt wurde seit der Berechnung geändert. Führen Sie sie in Sim Lab aus, um sie zu aktualisieren.",
} satisfies ResultsMessages;
