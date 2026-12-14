import type { storyEn } from "./en";

/** es messages of the story map (#290); see ./en.ts. */
export const storyEs: Record<keyof typeof storyEn, string> = {
  "tab.story": "Relato",
  "drawing.story": "mapa narrativo",
  "story.title": "Mapa narrativo",
  "story.intro":
    "Cuente el proyecto como una historia: cada capítulo lleva el mapa a un lugar, muestra las capas elegidas y un texto. Preséntelo a pantalla completa ante un ayuntamiento o el público.",
  "story.introView":
    "Recorra la historia del proyecto: cada capítulo mueve el mapa y muestra su texto. Preséntela a pantalla completa.",
  "story.present": "Presentar",
  "story.add": "Añadir capítulo",
  "story.full": "Una historia tiene como máximo {n} capítulos.",
  "story.newTitle": "Capítulo {n}",
  "story.untitled": "Capítulo sin título",
  "story.empty": "Este proyecto aún no tiene historia.",
  "story.emptyEdit":
    "Aún no hay capítulos. Lleve el mapa al lugar donde empieza la historia, elija las capas en Capas del mapa y añada un capítulo.",
  "story.chapters": "Capítulos",
  "story.edit": "Capítulo",
  "story.chapter": "capítulo",
  "story.chapterTitle": "Título",
  "story.text": "Texto",
  "story.textHint": "Deje una línea en blanco para empezar un párrafo nuevo.",
  "story.useView": "Usar la vista actual del mapa",
  "story.clearView": "Clear map view",
  "story.layersHint": "Mientras un capítulo está abierto, Capas del mapa fija las capas que muestra.",
  "story.moveUp": "Subir",
  "story.moveDown": "Bajar",
  "story.delete": "Eliminar",
  "story.confirmDelete": "¿Eliminar el capítulo «{name}»?",
  "story.stop": "Terminar la presentación",
  "story.counter": "Capítulo {n} de {total}",
  "story.previous": "Anterior",
  "story.next": "Siguiente",
  "story.end": "Fin",
};
