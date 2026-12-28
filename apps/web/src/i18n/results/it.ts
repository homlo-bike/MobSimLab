import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (it). */
export const resultsIt = {
  "results.saved": "Salvato con il progetto.",
  "results.savedAt": "Salvato con il progetto, calcolato il {when}.",
  "results.stale": "Non aggiornato: qualcosa da cui dipende è cambiato dopo il calcolo.",
  "results.staleAt": "Non aggiornato: qualcosa da cui dipende è cambiato dopo il calcolo del {when}.",
  "results.recalculate": "Ricalcola",
  "results.recalculating": "Ricalcolo in corso…",
  "results.saveFailed": "Impossibile salvarlo con il progetto: {error}",
  "results.noRun":
    "Nessuna simulazione completa di {scenario} finora: i passeggeri vengono dalle stime per formula finché non ne è stata eseguita una.",
  "results.openSimLab": "Apri Sim Lab",
  "results.fromRun": "Passeggeri dalla simulazione completa del {when}.",
  "results.fromOlderRun":
    "Passeggeri dalla simulazione completa del {when}, scelta in Sim Lab (non la più recente).",
  "results.changedSinceRun":
    "Il progetto è cambiato dalla simulazione completa del {when}: eseguila di nuovo in Sim Lab per aggiornare le tabelle.",
  "results.calculating": "Calcolo in corso",
  "results.step.railway": "Costruzione della ferrovia",
  "results.step.service": "Pianificazione del servizio feriale",
  "results.step.timetable": "Pianificazione dell’orario: {day}",
  "results.step.timetables": "Pianificazione degli orari",
  "results.step.costs": "Calcolo delle quantità per i costi",
  "results.step.benefits": "Calcolo dei tempi di viaggio per i benefici",
  "results.timeLeft": "ancora circa {time}",
  "results.sec": "{n} s",
  "results.min": "{n} min",
  "results.waitingMapData": "In attesa dei dati cartografici da OpenStreetMap",
  "results.done": "Fatto",
  "results.staleBar":
    "Tabelle, costi, orari e schema non sono aggiornati: il progetto è cambiato dopo il calcolo.",
  "results.notCalculated": "Non ancora calcolato: da questa ferrovia non è stato ancora calcolato nulla.",
  "results.notCalculatedRun":
    "Non ancora calcolato: da questa ferrovia non è stato ancora calcolato nulla. Esegui in Sim Lab per calcolarlo.",
  "results.staleBarRun":
    "Tabelle, costi, orari e schema non sono aggiornati: il progetto è cambiato dopo il calcolo. Esegui in Sim Lab per aggiornarli.",
} satisfies ResultsMessages;
