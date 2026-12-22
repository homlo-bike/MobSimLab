import { simlabEn } from "./en";

/** fr messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabFr: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "Simulez tout le système, ou une période, sur le serveur. La console montre chaque étape pendant son exécution.",
  "simlab.full": "Simulation complète",
  "simlab.period": "Une période",
  "simlab.check.capacity": "Trouver la capacité maximale",
  "simlab.check.ridership": "Estimations de fréquentation",
  "simlab.check.peaks": "Simuler les pointes routières",
  "simlab.check.conflicts": "Compter les conflits de véhicules",
  "simlab.run": "Lancer la simulation",
  "simlab.noLines": "Ajoutez d’abord des lignes",
  "simlab.journeyFirst": "Lancez d’abord une simulation complète.",
  "simlab.step": "Étape {n} sur {total} : {step}",
  "simlab.step.calendar": "Chiffres du jour",
  "simlab.step.movement": "Mouvement, {day}",
  "simlab.step.capacity": "Capacité, {period}",
  "simlab.step.road": "Pointe routière, {peak}",
  "simlab.step.ridership": "Fréquentation",
  "simlab.ridership.full":
    "{trips} déplacements par jour, dont {transit} en transports en commun ({zones} zones).",
  "simlab.ridership.quick":
    "Estimation rapide : {trips} déplacements par jour, dont {transit} en transports en commun ({zones} zones, regroupées pour aller plus vite).",
  "simlab.ridership.note": "Fréquentation non modélisée : {note}.",
  "simlab.done": "Simulation terminée.",
  "simlab.paused": "Simulation en pause.",
  "simlab.stopped": "Simulation arrêtée.",
  "simlab.pause": "Pause",
  "simlab.resume": "Reprendre",
  "simlab.saved": "Simulations enregistrées",
  "simlab.none": "Aucune simulation enregistrée.",
  "simlab.status.paused": "En pause",
  "simlab.stopFirst": "Arrêtez-la d’abord",
  "simlab.replay": "Rejeu",
  "simlab.day": "Jour",
  "simlab.time": "Heure",
  "simlab.prefs.title": "Simulation",
};
