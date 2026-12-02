import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (fr). */
export const consoleFr = {
  "console.tag.log": "Journal",
  "console.tag.serverLog": "Serveur",
  "console.tag.webLog": "Application web",
  "console.resize": "Faites glisser pour changer la hauteur de la console",
  "settings.consoleLogs": "Afficher les journaux dans la console",
  "settings.consoleLogs.about":
    "Lignes de journal du serveur et de cette application web, pour déboguer un problème",
  "settings.webLogLevel": "Niveau de journal de l’application web",
  "settings.serverLogLevel.adminOnly":
    "Le serveur écrit les lignes à partir de son niveau de journal. Seul un administrateur peut le changer.",
  "console.source.calculations": "Calculs",
  "console.run.capacity": "Test de capacité",
  "console.run.sweep": "Balayage de paramètres",
  "console.run.road": "Simulation routière",
  "console.run.calendar": "Exécution du calendrier",
  "console.run.demand": "Modèle de demande",
  "console.run.queued": "{job} attend le serveur.",
  "console.run.running": "{job} a démarré sur le serveur.",
  "console.run.progress": "{job} : {percent} % effectué.",
  "console.run.ready": "{job} est prêt.",
  "console.run.cancelled": "{job} a été annulé.",
  "console.run.deleted": "{job} a été supprimé.",
  "console.calc.step": "{job} : {step}…",
} satisfies ConsoleMessages;
