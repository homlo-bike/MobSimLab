import type { scenariosUiEn } from "./en";

/** fr messages of project scenarios; see ./en.ts. */
export const scenariosUiFr: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Par défaut",
  "scn2.title": "Scénarios",
  "scn2.intro":
    "Chaque objet appartient à un ou plusieurs scénarios. La carte montre le scénario choisi dans Couches.",
  "scn2.nameOf": "Nom de {name}",
  "scn2.up": "Monter",
  "scn2.down": "Descendre",
  "scn2.archive": "Archiver",
  "scn2.unarchive": "Restaurer",
  "scn2.archived": "Archivé",
  "scn2.deleteConfirm":
    "Supprimer {name} ? Les objets présents seulement dans ce scénario sont aussi supprimés.",
  "scn2.deleteYes": "Supprimer",
  "scn2.lastOne": "Dernier scénario",
  "scn2.new": "Nouveau scénario",
  "scn2.copyFrom": "Copier les objets de",
  "scn2.copyNone": "Aucun",
  "scn2.add": "Ajouter le scénario",
  "scn2.field": "Scénarios",
  "scn2.ownSetup": "A sa propre configuration",
  "scn2.mapLabel": "Scénario",
  "scn2.compareIntro": "Chiffres de chaque scénario. Gérez les scénarios dans les préférences du projet.",
  "scn2.shownTag": "Sur la carte",
  "scn2.vsShown": "{change} par rapport à {name}",
  "scn2.runRow": "Simulation complète",
  "scn2.runOf": "Dernière exécution : {when}",
  "scn2.runOlder": "Exécution choisie : {when}",
  "scn2.noRun": "Aucune exécution",
  "scn2.runStale": "Exécution obsolète",
  "scn2.run": "Exécuter",
  "scn2.runName": "Exécuter {name}",
  "scn2.runNote": "Exécuter ouvre Sim Lab avec ce scénario sur la carte.",
};
