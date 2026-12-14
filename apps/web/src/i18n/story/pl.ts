import type { storyEn } from "./en";

/** pl messages of the story map (#290); see ./en.ts. */
export const storyPl: Record<keyof typeof storyEn, string> = {
  "tab.story": "Opowieść",
  "drawing.story": "mapa narracyjna",
  "story.title": "Mapa narracyjna",
  "story.intro":
    "Opowiedz projekt jak historię: każdy rozdział przenosi mapę w dane miejsce, pokazuje wybrane warstwy i tekst. Zaprezentuj go na pełnym ekranie radzie miasta lub mieszkańcom.",
  "story.introView":
    "Przejdź przez historię projektu: każdy rozdział przesuwa mapę i pokazuje swój tekst. Zaprezentuj ją na pełnym ekranie.",
  "story.present": "Prezentuj",
  "story.add": "Dodaj rozdział",
  "story.full": "Historia ma najwyżej {n} rozdziałów.",
  "story.newTitle": "Rozdział {n}",
  "story.untitled": "Rozdział bez tytułu",
  "story.empty": "Ten projekt nie ma jeszcze historii.",
  "story.emptyEdit":
    "Brak rozdziałów. Przesuń mapę tam, gdzie zaczyna się historia, wybierz warstwy w Warstwach mapy, a potem dodaj rozdział.",
  "story.chapters": "Rozdziały",
  "story.edit": "Rozdział",
  "story.chapter": "rozdział",
  "story.chapterTitle": "Tytuł",
  "story.text": "Tekst",
  "story.textHint": "Pusta linia zaczyna nowy akapit.",
  "story.useView": "Użyj obecnego widoku mapy",
  "story.clearView": "Clear map view",
  "story.layersHint": "Gdy rozdział jest otwarty, Warstwy mapy ustalają, które warstwy pokazuje.",
  "story.moveUp": "W górę",
  "story.moveDown": "W dół",
  "story.delete": "Usuń",
  "story.confirmDelete": "Usunąć rozdział „{name}”?",
  "story.stop": "Zakończ prezentację",
  "story.counter": "Rozdział {n} z {total}",
  "story.previous": "Wstecz",
  "story.next": "Dalej",
  "story.end": "Koniec",
};
