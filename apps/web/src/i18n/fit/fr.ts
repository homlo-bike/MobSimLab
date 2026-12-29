import type { FitMessages } from "./en";

/** Fit report messages (fr). */
export const fitFr = {
  "tnav.demand.fit": "Ajustement du modèle",
  "fit.title": "Ajustement du modèle",
  "fit.intro":
    "Compare les montées d'un jour ouvré de la simulation complète avec celles observées. Un GEH inférieur à 5 est une bonne correspondance ; les chiffres journaliers sont répartis sur {hours} heures, car le GEH vaut pour des flux horaires.",
  "fit.noRun": "Lancez une simulation complète avec Fréquentation dans Sim Lab pour comparer.",
  "fit.nothing": "Rien d'observé pour l'instant. Saisissez les montées par arrêt ci-dessous.",
  "fit.counts": "Comptages observés",
  "fit.stations": "Montées saisies",
  "fit.col.set": "Observations",
  "fit.col.compared": "Comparés",
  "fit.col.geh": "GEH sous 5",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} sur {total}",
  "fit.col.item": "Ligne ou arrêt",
  "fit.col.observed": "Observé",
  "fit.col.modelled": "Modélisé",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "Ligne",
  "fit.kind.stop": "Arrêt",
  "fit.notInRun": "Absent du calcul",
  "fit.rows": "Chaque comptage ({n})",
  "fit.rowsTyped": "Chaque arrêt ({n})",
  "fit.shares": "Parts modales",
  "fit.col.mode": "Mode",
  "fit.mode.transit": "Transports publics",
  "fit.mode.car": "Voiture",
  "fit.mode.walk": "Marche",
  "fit.mode.cycle": "Vélo",
  "fit.carKm": "Trajet moyen en voiture",
  "fit.typedHelp": "Les calculs de Sim Lab se calibrent sur les montées saisies par arrêt.",
  "fit.remove": "Retirer les comptages",
  "fit.removeConfirm":
    "Retirer les {count} comptages importés ? Seul un agent IA peut les importer à nouveau.",
} satisfies FitMessages;
