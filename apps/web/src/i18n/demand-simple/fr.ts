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
  "dzone2.none": "Pas encore de zones : publiez une ligne.",
  "dem2.quickRun": "Exécution rapide",
  "dem2.quickDone": "Exécution rapide du {when}.",
  "dem2.quickNote":
    "Une exécution rapide sur {zones} zones plus grandes, sans les bénéfices de l'évaluation : un ordre de grandeur des voyageurs. Utilisez une exécution complète pour la fréquentation du projet.",
  "dem2.quickTag": ", exécution rapide",
};
