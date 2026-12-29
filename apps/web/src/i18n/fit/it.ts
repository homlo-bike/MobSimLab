import type { FitMessages } from "./en";

/** Fit report messages (it). */
export const fitIt = {
  "tnav.demand.fit": "Adattamento del modello",
  "fit.title": "Adattamento del modello",
  "fit.intro":
    "Confronta le salite feriali della simulazione completa con quelle osservate. Un GEH sotto 5 è una buona corrispondenza; i valori feriali sono distribuiti su {hours} ore, perché il GEH è pensato per flussi orari.",
  "fit.noRun": "Esegui in Sim Lab una simulazione completa con Passeggeri per confrontare.",
  "fit.nothing": "Ancora nessuna osservazione. Inserisci sotto le salite per fermata.",
  "fit.counts": "Conteggi osservati",
  "fit.stations": "Salite inserite",
  "fit.col.set": "Osservazioni",
  "fit.col.compared": "Confrontati",
  "fit.col.geh": "GEH sotto 5",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} di {total}",
  "fit.col.item": "Linea o fermata",
  "fit.col.observed": "Osservato",
  "fit.col.modelled": "Modellato",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "Linea",
  "fit.kind.stop": "Fermata",
  "fit.notInRun": "Non nell'esecuzione",
  "fit.rows": "Ogni conteggio ({n})",
  "fit.rowsTyped": "Ogni fermata ({n})",
  "fit.shares": "Ripartizione modale",
  "fit.col.mode": "Modo",
  "fit.mode.transit": "Trasporto pubblico",
  "fit.mode.car": "Auto",
  "fit.mode.walk": "A piedi",
  "fit.mode.cycle": "Bicicletta",
  "fit.carKm": "Viaggio medio in auto",
  "fit.typedHelp": "Le esecuzioni di Sim Lab si calibrano sulle salite inserite per fermata.",
  "fit.remove": "Rimuovi conteggi",
  "fit.removeConfirm":
    "Rimuovere tutti i {count} conteggi importati? Solo un agente IA può importarli di nuovo.",
} satisfies FitMessages;
