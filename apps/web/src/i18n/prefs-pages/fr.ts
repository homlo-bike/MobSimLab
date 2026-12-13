import type { prefsPagesEn } from "./en";

/** fr messages of Project preferences pages; see ./en.ts. */
export const prefsPagesFr: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "Import et export",
  "prefs.spareTitle": "Véhicules de réserve",
  "prefs.spareIntro":
    "Véhicules gardés en réserve en plus de ceux en service à la pointe, en part de ceux-ci, pour chaque mode. La flotte dans Tableaux → Horaires les compte.",
  "tt.tbl.blocksText":
    "Chaque roulement est la journée d'un véhicule (un train pour le ferroviaire) : sa sortie du dépôt, ses courses l'une après l'autre avec le battement à chaque terminus, et sa rentrée. La flotte compte un véhicule par roulement plus les véhicules de réserve définis dans les préférences du projet.",
  "ben.variablesShow": "Afficher les variables",
  "ben.variablesTitle": "Variables des formules",
};
