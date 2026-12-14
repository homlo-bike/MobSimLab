import type { storyEn } from "./en";

/** it messages of the story map (#290); see ./en.ts. */
export const storyIt: Record<keyof typeof storyEn, string> = {
  "tab.story": "Racconto",
  "drawing.story": "mappa narrativa",
  "story.title": "Mappa narrativa",
  "story.intro":
    "Racconta il progetto come una storia: ogni capitolo sposta la mappa su un luogo, mostra i livelli scelti e un testo. Presentalo a schermo intero a un consiglio o al pubblico.",
  "story.introView":
    "Scorri la storia del progetto: ogni capitolo sposta la mappa e mostra il suo testo. Presentala a schermo intero.",
  "story.present": "Presenta",
  "story.add": "Aggiungi capitolo",
  "story.full": "Una storia ha al massimo {n} capitoli.",
  "story.newTitle": "Capitolo {n}",
  "story.untitled": "Capitolo senza titolo",
  "story.empty": "Questo progetto non ha ancora una storia.",
  "story.emptyEdit":
    "Nessun capitolo. Sposta la mappa dove inizia la storia, scegli i livelli in Livelli della mappa, poi aggiungi un capitolo.",
  "story.chapters": "Capitoli",
  "story.edit": "Capitolo",
  "story.chapter": "capitolo",
  "story.chapterTitle": "Titolo",
  "story.text": "Testo",
  "story.textHint": "Lascia una riga vuota per iniziare un nuovo paragrafo.",
  "story.useView": "Usa la vista attuale della mappa",
  "story.clearView": "Clear map view",
  "story.layersHint": "Mentre un capitolo è aperto, Livelli della mappa imposta i livelli che mostra.",
  "story.moveUp": "Sposta su",
  "story.moveDown": "Sposta giù",
  "story.delete": "Elimina",
  "story.confirmDelete": "Eliminare il capitolo «{name}»?",
  "story.stop": "Termina la presentazione",
  "story.counter": "Capitolo {n} di {total}",
  "story.previous": "Precedente",
  "story.next": "Successivo",
  "story.end": "Fine",
};
