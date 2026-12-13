import type { layoutEn } from "./en";

/** fr messages of the reworked project layout; see ./en.ts. */
export const layoutFr: Record<keyof typeof layoutEn, string> = {
  "layout.story": "Mode récit",
  "layout.storyExit": "Quitter le mode récit",
  "layout.street.create": "Créer une ligne",
  "layout.street.close": "Fermer la ligne",
  "layout.rail.split": "Couper la voie",
  "layout.rail.join": "Joindre les voies",
  "layout.rail.selectFirst": "Select a track first",
  "layout.rail.hint.split": "Cliquez sur la voie sélectionnée à l’endroit où la couper en deux.",
  "layout.rail.joined": "Les voies sont jointes en voie {a}.",
  "layout.rail.changeoverOnEnd":
    "Un changement de système se place sur une extrémité de voie : cliquez sur l’extrémité d’une voie.",
  "layout.setup.latchHint":
    "Cliquez sur des rues ou des carrefours pour les sélectionner ; cliquez à nouveau pour les retirer.",
  "layout.reg.searchButton": "Rechercher",
  "layout.reg.searching": "Recherche de « {query} »…",
  "layout.acc.osmTitle": "Lieux d’OpenStreetMap",
  "layout.acc.osmHint": "Choisissez les types de lieux qui comptent comme opportunités.",
  "layout.acc.pointsTitle": "Vos points sur la carte",
  "layout.acc.pointsHint":
    "Ajoutez des lieux absents des données cartographiques, comme une clinique, une école ou un grand employeur, avec ce qu’ils sont.",
  "layout.acc.addPoint": "Ajouter un point de destination",
  "layout.acc.placing": "Cliquez sur la carte à l’emplacement du lieu (Échap pour arrêter)",
  "layout.acc.newPoint": "Nouveau point de destination",
  "layout.acc.category": "Ce que c’est",
  "layout.acc.description": "Description",
  "layout.acc.savePoint": "Ajouter le point",
  "layout.acc.removePoint": "Retirer {name}",
  "layout.acc.cat.health": "Santé",
  "layout.acc.cat.education": "Éducation",
  "layout.acc.cat.work": "Travail",
  "layout.acc.cat.shopping": "Commerces",
  "layout.acc.cat.leisure": "Loisirs",
  "layout.acc.cat.other": "Autre",
};
