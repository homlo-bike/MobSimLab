import type { demandSimpleEn } from "./en";

/** fr messages of the simplified demand model; see ./en.ts. */
export const demandSimpleFr: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "Résumé",
  "dem2.riders": "Voyageurs",
  "dem2.people": "Habitants",
  "dem2.jobs": "Emplois",
  "dem2.trips": "Déplacements par jour ouvré",
  "dem2.quick": "Estimation rapide",
  "dem2.fromRegions": "{count} zones utilisent vos valeurs de régions.",
  "dzone2.none": "Pas encore de zones : lancez les lignes dans Sim Lab.",
};
