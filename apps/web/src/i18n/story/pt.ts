import type { storyEn } from "./en";

/** pt messages of the story map (#290); see ./en.ts. */
export const storyPt: Record<keyof typeof storyEn, string> = {
  "tab.story": "História",
  "drawing.story": "mapa narrativo",
  "story.title": "Mapa narrativo",
  "story.intro":
    "Conte o projeto como uma história: cada capítulo leva o mapa a um lugar, mostra as camadas escolhidas e um texto. Apresente-o em ecrã inteiro a uma câmara municipal ou ao público.",
  "story.introView":
    "Percorra a história do projeto: cada capítulo move o mapa e mostra o seu texto. Apresente-a em ecrã inteiro.",
  "story.present": "Apresentar",
  "story.add": "Adicionar capítulo",
  "story.full": "Uma história tem no máximo {n} capítulos.",
  "story.newTitle": "Capítulo {n}",
  "story.untitled": "Capítulo sem título",
  "story.empty": "Este projeto ainda não tem história.",
  "story.emptyEdit":
    "Ainda não há capítulos. Leve o mapa para onde a história começa, escolha as camadas em Camadas do mapa e adicione um capítulo.",
  "story.chapters": "Capítulos",
  "story.edit": "Capítulo",
  "story.chapter": "capítulo",
  "story.chapterTitle": "Título",
  "story.text": "Texto",
  "story.textHint": "Deixe uma linha em branco para começar um novo parágrafo.",
  "story.useView": "Definir vista do mapa",
  "story.clearView": "Limpar vista do mapa",
  "story.layersHint": "Enquanto um capítulo está aberto, Camadas do mapa define as camadas que ele mostra.",
  "story.moveUp": "Subir",
  "story.moveDown": "Descer",
  "story.delete": "Eliminar",
  "story.confirmDelete": "Eliminar o capítulo “{name}”?",
  "story.stop": "Terminar a apresentação",
  "story.counter": "Capítulo {n} de {total}",
  "story.previous": "Anterior",
  "story.next": "Seguinte",
  "story.end": "Fim",
};
