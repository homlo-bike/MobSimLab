import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (fr). */
export const resultsFr = {
  "results.saved": "Enregistré avec le projet.",
  "results.savedAt": "Enregistré avec le projet, calculé le {when}.",
  "results.stale": "Obsolète : un élément dont il dépend a changé depuis son calcul.",
  "results.staleAt": "Obsolète : un élément dont il dépend a changé depuis son calcul le {when}.",
  "results.recalculate": "Recalculer",
  "results.recalculating": "Recalcul en cours…",
  "results.saveFailed": "Impossible de l’enregistrer avec le projet : {error}",
  "results.noRun":
    "Pas encore de simulation complète de {scenario} : la fréquentation vient des estimations par formule jusqu'à ce qu'une ait tourné.",
  "results.openSimLab": "Ouvrir Sim Lab",
  "results.fromRun": "Fréquentation issue de la simulation complète du {when}.",
  "results.fromOlderRun":
    "Fréquentation issue de la simulation complète du {when}, choisie dans Sim Lab (pas la plus récente).",
  "results.changedSinceRun":
    "Le projet a changé depuis la simulation complète du {when} : relancez-la dans Sim Lab pour mettre à jour les tableaux.",
  "results.calculating": "Calcul en cours",
  "results.step.railway": "Construction du réseau ferré",
  "results.step.service": "Planification du service de semaine",
  "results.step.timetable": "Planification de l’horaire : {day}",
  "results.step.timetables": "Planification des horaires",
  "results.step.costs": "Calcul des quantités pour les coûts",
  "results.step.benefits": "Calcul des temps de trajet pour les bénéfices",
  "results.timeLeft": "encore environ {time}",
  "results.sec": "{n} s",
  "results.min": "{n} min",
  "results.waitingMapData": "En attente des données cartographiques d’OpenStreetMap",
  "results.done": "Terminé",
  "results.staleBar":
    "Les tableaux, les coûts, les horaires et le schéma ne sont plus à jour : le projet a changé depuis leur calcul.",
  "results.notCalculated": "Pas encore calculé : rien n’a été calculé à partir de ce réseau ferré.",
  "results.notCalculatedRun":
    "Pas encore calculé : rien n’a été calculé à partir de ce réseau ferré. Lancez Sim Lab pour le calculer.",
  "results.staleBarRun":
    "Les tableaux, les coûts, les horaires et le schéma ne sont plus à jour : le projet a changé depuis leur calcul. Lancez Sim Lab pour les mettre à jour.",
} satisfies ResultsMessages;
