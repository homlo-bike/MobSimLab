import type { prefsPagesEn } from "./en";

/** nl messages of Project preferences pages; see ./en.ts. */
export const prefsPagesNl: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "Importeren en exporteren",
  "prefs.spareTitle": "Reservevoertuigen",
  "prefs.spareIntro":
    "Voertuigen die in reserve worden gehouden naast die in dienst in de spits, als aandeel daarvan, per modaliteit. De vloot in Tabellen → Dienstregelingen telt ze mee.",
  "tt.tbl.blocksText":
    "Elke omloop is de dag van één voertuig (één trein bij het spoor): het uitrukken uit de remise, de ritten na elkaar met de keertijd aan elk eind, en het inrukken. De vloot is één voertuig per omloop plus de reservevoertuigen uit de projectvoorkeuren.",
  "ben.variablesShow": "Variabelen tonen",
  "ben.variablesTitle": "Variabelen van de formules",
};
