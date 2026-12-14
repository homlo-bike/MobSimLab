import type { storyEn } from "./en";

/** fr messages of the story map (#290); see ./en.ts. */
export const storyFr: Record<keyof typeof storyEn, string> = {
  "tab.story": "Récit",
  "drawing.story": "carte narrative",
  "story.title": "Carte narrative",
  "story.intro":
    "Racontez le projet comme une histoire : chaque chapitre déplace la carte vers un lieu, affiche les couches choisies et un texte. Présentez-le en plein écran à un conseil ou au public.",
  "story.introView":
    "Parcourez le récit du projet : chaque chapitre déplace la carte et affiche son texte. Présentez-le en plein écran.",
  "story.present": "Présenter",
  "story.add": "Ajouter un chapitre",
  "story.full": "Un récit compte au plus {n} chapitres.",
  "story.newTitle": "Chapitre {n}",
  "story.untitled": "Chapitre sans titre",
  "story.empty": "Ce projet n’a pas encore de récit.",
  "story.emptyEdit":
    "Aucun chapitre. Placez la carte là où le récit commence, choisissez les couches dans Couches de la carte, puis ajoutez un chapitre.",
  "story.chapters": "Chapitres",
  "story.edit": "Chapitre",
  "story.chapter": "chapitre",
  "story.chapterTitle": "Titre",
  "story.text": "Texte",
  "story.textHint": "Laissez une ligne vide pour commencer un nouveau paragraphe.",
  "story.useView": "Utiliser la vue actuelle de la carte",
  "story.clearView": "Clear map view",
  "story.layersHint":
    "Tant qu’un chapitre est ouvert, Couches de la carte définit les couches qu’il affiche.",
  "story.moveUp": "Monter",
  "story.moveDown": "Descendre",
  "story.delete": "Supprimer",
  "story.confirmDelete": "Supprimer le chapitre « {name} » ?",
  "story.stop": "Arrêter la présentation",
  "story.counter": "Chapitre {n} sur {total}",
  "story.previous": "Précédent",
  "story.next": "Suivant",
  "story.end": "Fin",
};
