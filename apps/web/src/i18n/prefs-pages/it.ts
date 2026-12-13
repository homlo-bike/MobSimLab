import type { prefsPagesEn } from "./en";

/** it messages of Project preferences pages; see ./en.ts. */
export const prefsPagesIt: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "Importa ed esporta",
  "prefs.spareTitle": "Veicoli di riserva",
  "prefs.spareIntro":
    "Veicoli tenuti di riserva oltre a quelli in servizio nell'ora di punta, come quota di questi, per ogni modo. La flotta in Tabelle → Orari li conta.",
  "tt.tbl.blocksText":
    "Ogni turno è la giornata di un veicolo (un treno per la ferrovia): l'uscita dal deposito, le corse una dopo l'altra con la sosta a ogni capolinea e il rientro. La flotta è un veicolo per turno più i veicoli di riserva impostati nelle preferenze del progetto.",
  "ben.variablesShow": "Mostra le variabili",
  "ben.variablesTitle": "Variabili delle formule",
};
