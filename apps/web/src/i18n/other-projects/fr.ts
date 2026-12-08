import type { otherProjectsEn } from "./en";

/** Français: messages of the other projects shown as read-only map layers. */
export const otherProjectsFr: Record<keyof typeof otherProjectsEn, string> = {
  "otherProjects.tag": "Autre projet",
  "otherProjects.unnamed": "Autre projet",
  "otherProjects.add": "Afficher un autre projet…",
  "otherProjects.pick": "Projet à afficher",
  "otherProjects.choose": "Choisir un projet",
  "otherProjects.none": "Aucun autre projet que vous pouvez ouvrir",
  "otherProjects.loading": "Chargement de vos projets…",
  "otherProjects.pickHint":
    "Son réseau s'affiche en couche en lecture seule pour tous les membres de ce projet. C'est un instantané : les changements faits là-bas apparaissent ici dès que quelqu'un l'actualise.",
  "otherProjects.addThis": "Afficher",
  "otherProjects.adding": "Prise de l'instantané…",
  "otherProjects.close": "Fermer",
  "otherProjects.full": "Au plus {n} autres projets peuvent être affichés.",
  "otherProjects.snapshot": "Instantané du {date} :",
  "otherProjects.counts": "{lines} lignes, {stops} arrêts, {stations} gares, {depots} dépôts.",
  "otherProjects.readOnly":
    "Lecture seule. Cliquez sur une ligne, un arrêt, une gare, un dépôt ou une voie pour voir de quoi il s'agit. Les nouveaux arrêts et gares s'aimantent à ses arrêts et gares.",
  "otherProjects.show": "Afficher",
  "otherProjects.element.lines": "Lignes",
  "otherProjects.element.stops": "Arrêts et gares",
  "otherProjects.element.depots": "Dépôts",
  "otherProjects.element.tracks": "Voies ferrées",
  "otherProjects.refresh": "Actualiser l'instantané",
  "otherProjects.refreshing": "Actualisation…",
  "otherProjects.remove": "Retirer",
  "otherProjects.failed": "Impossible de prendre un instantané de {name} : {error}",
  "otherProjects.tooLarge":
    "Les instantanés sont trop volumineux pour être enregistrés avec ce projet. Retirez d'abord un autre projet.",
  "otherProjects.kind.line": "Ligne",
  "otherProjects.kind.stop": "Arrêt",
  "otherProjects.kind.station": "Gare",
  "otherProjects.kind.depot": "Dépôt",
  "otherProjects.kind.track": "Voie",
  "otherProjects.click.lines": "Lignes : {lines}",
  "otherProjects.click.note": "Autre projet, lecture seule (instantané du {date})",
};
