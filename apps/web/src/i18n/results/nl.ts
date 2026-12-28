import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (nl). */
export const resultsNl = {
  "results.saved": "Opgeslagen bij het project.",
  "results.savedAt": "Opgeslagen bij het project, berekend op {when}.",
  "results.stale": "Verouderd: iets waarvan het afhangt is gewijzigd sinds de berekening.",
  "results.staleAt": "Verouderd: iets waarvan het afhangt is gewijzigd sinds de berekening op {when}.",
  "results.recalculate": "Opnieuw berekenen",
  "results.recalculating": "Wordt opnieuw berekend…",
  "results.saveFailed": "Kon niet bij het project worden opgeslagen: {error}",
  "results.noRun":
    "Nog geen volledige simulatie van {scenario}: reizigersaantallen komen uit de formuleramingen tot er een gedraaid heeft.",
  "results.openSimLab": "Sim Lab openen",
  "results.fromRun": "Reizigersaantallen uit de volledige simulatie van {when}.",
  "results.fromOlderRun":
    "Reizigers uit de volledige simulatie van {when}, gekozen in Sim Lab (niet de nieuwste).",
  "results.changedSinceRun":
    "Het project is gewijzigd sinds de volledige simulatie van {when}: voer die opnieuw uit in Sim Lab om de tabellen bij te werken.",
  "results.calculating": "Bezig met berekenen",
  "results.step.railway": "Spoorweg wordt opgebouwd",
  "results.step.service": "Dienst op werkdagen wordt gepland",
  "results.step.timetable": "Dienstregeling wordt gepland: {day}",
  "results.step.timetables": "Dienstregelingen worden gepland",
  "results.step.costs": "Hoeveelheden voor de kosten worden berekend",
  "results.step.benefits": "Reistijden voor de baten worden berekend",
  "results.timeLeft": "nog ongeveer {time}",
  "results.sec": "{n} s",
  "results.min": "{n} min",
  "results.waitingMapData": "Wachten op kaartgegevens van OpenStreetMap",
  "results.done": "Klaar",
  "results.staleBar":
    "Tabellen, kosten, dienstregelingen en schema zijn verouderd: het project is gewijzigd sinds de berekening.",
  "results.notCalculated": "Nog niet berekend: uit deze spoorweg is nog niets berekend.",
  "results.notCalculatedRun":
    "Nog niet berekend: uit deze spoorweg is nog niets berekend. Voer uit in Sim Lab om het te berekenen.",
  "results.staleBarRun":
    "Tabellen, kosten, dienstregelingen en schema zijn verouderd: het project is gewijzigd sinds de berekening. Voer uit in Sim Lab om ze bij te werken.",
} satisfies ResultsMessages;
