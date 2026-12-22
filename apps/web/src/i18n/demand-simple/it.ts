import type { demandSimpleEn } from "./en";

/** it messages of the simplified demand model; see ./en.ts. */
export const demandSimpleIt: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "Riepilogo",
  "dem2.riders": "Passeggeri",
  "dem2.people": "Abitanti",
  "dem2.jobs": "Posti di lavoro",
  "dem2.trips": "Spostamenti per giorno feriale",
  "dem2.quick": "Stima rapida",
  "dem2.fromRegions": "{count} zone usano i valori delle tue regioni.",
  "dzone2.none": "Ancora nessuna zona: pubblica una linea.",
  "dem2.quickRun": "Esecuzione rapida",
  "dem2.quickDone": "Esecuzione rapida del {when}.",
  "dem2.quickNote":
    "Un'esecuzione rapida su {zones} zone più grandi, senza i benefici per la valutazione: un'indicazione di massima dei passeggeri. Usa un'esecuzione completa per la domanda del progetto.",
  "dem2.quickTag": ", esecuzione rapida",
};
