import type { storyEn } from "./en";

/** nl messages of the story map (#290); see ./en.ts. */
export const storyNl: Record<keyof typeof storyEn, string> = {
  "tab.story": "Verhaal",
  "drawing.story": "verhaalkaart",
  "story.title": "Verhaalkaart",
  "story.intro":
    "Vertel het project als een verhaal: elk hoofdstuk brengt de kaart naar een plek, toont de gekozen lagen en een tekst. Presenteer het schermvullend aan een gemeenteraad of het publiek.",
  "story.introView":
    "Loop het verhaal van het project door: elk hoofdstuk verplaatst de kaart en toont zijn tekst. Presenteer het schermvullend.",
  "story.present": "Presenteren",
  "story.add": "Hoofdstuk toevoegen",
  "story.full": "Een verhaal heeft hoogstens {n} hoofdstukken.",
  "story.newTitle": "Hoofdstuk {n}",
  "story.untitled": "Hoofdstuk zonder titel",
  "story.empty": "Dit project heeft nog geen verhaal.",
  "story.emptyEdit":
    "Nog geen hoofdstukken. Breng de kaart naar waar het verhaal begint, kies de lagen in Kaartlagen en voeg dan een hoofdstuk toe.",
  "story.chapters": "Hoofdstukken",
  "story.edit": "Hoofdstuk",
  "story.chapter": "hoofdstuk",
  "story.chapterTitle": "Titel",
  "story.text": "Tekst",
  "story.textHint": "Laat een lege regel om een nieuwe alinea te beginnen.",
  "story.useView": "Huidige kaartweergave gebruiken",
  "story.clearView": "Clear map view",
  "story.layersHint": "Zolang een hoofdstuk open is, bepaalt Kaartlagen welke lagen het toont.",
  "story.moveUp": "Omhoog",
  "story.moveDown": "Omlaag",
  "story.delete": "Verwijderen",
  "story.confirmDelete": "Het hoofdstuk ‘{name}’ verwijderen?",
  "story.stop": "Presentatie stoppen",
  "story.counter": "Hoofdstuk {n} van {total}",
  "story.previous": "Vorige",
  "story.next": "Volgende",
  "story.end": "Einde",
};
