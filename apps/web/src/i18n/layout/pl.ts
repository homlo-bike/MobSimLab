import type { layoutEn } from "./en";

/** pl messages of the reworked project layout; see ./en.ts. */
export const layoutPl: Record<keyof typeof layoutEn, string> = {
  "layout.story": "Tryb opowieści",
  "layout.storyExit": "Wyjdź z trybu opowieści",
  "layout.street.create": "Utwórz linię",
  "layout.street.close": "Zamknij linię",
  "layout.rail.split": "Podziel tor",
  "layout.rail.join": "Połącz tory",
  "layout.rail.selectFirst": "Select a track first",
  "layout.rail.hint.split": "Kliknij wybrany tor w miejscu, gdzie ma zostać przecięty na dwa.",
  "layout.rail.joined": "Tory połączono w tor {a}.",
  "layout.rail.changeoverOnEnd": "Zmiana systemu leży na końcu toru: kliknij koniec toru.",
  "layout.setup.latchHint":
    "Kliknij ulice lub skrzyżowania, aby je wybrać; kliknij ponownie, aby je usunąć z wyboru.",
  "layout.reg.searchButton": "Szukaj",
  "layout.reg.searching": "Szukanie „{query}”…",
  "layout.acc.osmTitle": "Miejsca z OpenStreetMap",
  "layout.acc.osmHint": "Wybierz, jakie rodzaje miejsc liczą się jako możliwości.",
  "layout.acc.pointsTitle": "Twoje punkty na mapie",
  "layout.acc.pointsHint":
    "Dodaj miejsca, których nie ma w danych mapy, np. przychodnię, szkołę lub dużego pracodawcę, wraz z tym, czym są.",
  "layout.acc.addPoint": "Dodaj punkt docelowy",
  "layout.acc.placing": "Kliknij mapę w miejscu, gdzie jest to miejsce (Esc, aby przerwać)",
  "layout.acc.newPoint": "Nowy punkt docelowy",
  "layout.acc.category": "Co to jest",
  "layout.acc.description": "Opis",
  "layout.acc.savePoint": "Dodaj punkt",
  "layout.acc.removePoint": "Usuń {name}",
  "layout.acc.cat.health": "Zdrowie",
  "layout.acc.cat.education": "Edukacja",
  "layout.acc.cat.work": "Praca",
  "layout.acc.cat.shopping": "Zakupy",
  "layout.acc.cat.leisure": "Wypoczynek",
  "layout.acc.cat.other": "Inne",
};
