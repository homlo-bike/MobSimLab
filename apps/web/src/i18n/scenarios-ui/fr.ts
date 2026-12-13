import type { scenariosUiEn } from "./en";

/** fr messages of project scenarios; see ./en.ts. */
export const scenariosUiFr: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Par défaut",
  "scn2.title": "Scénarios",
  "scn2.intro":
    "Chaque scénario est une étape du projet. Chaque objet appartient à un ou plusieurs scénarios, cochés dans ses paramètres, pour ne rien dessiner deux fois. La carte, les outils et les tableaux montrent le scénario choisi dans Couches de la carte, et les nouveaux objets y sont placés.",
  "scn2.nameOf": "Nom de {name}",
  "scn2.up": "Monter {name}",
  "scn2.down": "Descendre {name}",
  "scn2.archive": "Archiver",
  "scn2.unarchive": "Restaurer",
  "scn2.archived": "archivé",
  "scn2.deleteConfirm": "Supprimer {name} ? Les objets qui n'appartiennent qu'à lui sont aussi supprimés.",
  "scn2.deleteYes": "Supprimer",
  "scn2.lastOne": "Un projet garde au moins un scénario.",
  "scn2.new": "Nouveau scénario",
  "scn2.copyFrom": "Commencer avec les objets de",
  "scn2.copyNone": "Aucun objet",
  "scn2.add": "Ajouter le scénario",
  "scn2.field": "Scénarios",
  "scn2.mapLabel": "Scénario",
  "scn2.compareIntro":
    "Les chiffres de chaque scénario, calculés à partir des objets qui lui appartiennent. Créez et gérez les scénarios dans Préférences du projet → Scénarios.",
  "scn2.shownTag": "sur la carte",
  "scn2.vsShown": "{change} par rapport à {name}",
};
