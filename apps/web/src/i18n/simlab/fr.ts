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
  "simlab.step.ferry": "Ferries, {period}",
  "simlab.ferry.roundTrip": "Rotation",
  "simlab.ferry.trips": "{n} traversées sur la période",
  "simlab.ferry.vessels": "Navires",
  "simlab.ferry.berthWaits": "Attentes à quai",
  "simlab.ferry.berthWaitsHint": "par passage, {min} min au total",
  "simlab.ferry.pierWaits": "{pier} : {waits} attentes par passage, {min} min au total (postes : {berths}).",
  "simlab.ferry.left":
    "Après la période, les navires ont encore {min} min de retard en moyenne : l’escale aux terminus est trop courte pour rattraper.",
  "simlab.ferry.method":
    "Chaque ligne de ferry a tourné {runs} fois avec les départs en retard du test ferroviaire ; un départ de plus de {late} de retard compte comme en retard. Un navire attend au large tant que tous les postes du quai sont pris. Les lignes qui partagent un quai en ont chacune les postes.",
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
  "simlab.showInTables": "Afficher dans Tableaux",
  "simlab.shownInTables": "Affichée dans Tableaux",
  "simlab.runRecord": "Fiche d'exécution",
  "simlab.none": "Aucune simulation enregistrée.",
  "simlab.tag": "Scénario : {name}",
  "simlab.tagHidden":
    "La carte ne peut pas passer au scénario de cette simulation, {name} : il a été archivé ou supprimé.",
  "simlab.status.paused": "En pause",
  "simlab.stopFirst": "Arrêtez-la d’abord",
  "simlab.replay": "Rejeu",
  "simlab.day": "Jour",
  "simlab.time": "Heure",
  "simlab.prefs.title": "Simulation",
};
