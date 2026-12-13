import type { scenariosUiEn } from "./en";

/** pl messages of project scenarios; see ./en.ts. */
export const scenariosUiPl: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Domyślny",
  "scn2.title": "Scenariusze",
  "scn2.intro":
    "Każdy scenariusz to etap projektu. Każdy obiekt należy do jednego lub kilku scenariuszy, zaznaczonych w jego ustawieniach, więc nic nie jest rysowane dwa razy. Mapa, narzędzia i tabele pokazują scenariusz wybrany w Warstwach mapy, a nowe obiekty trafiają do niego.",
  "scn2.nameOf": "Nazwa: {name}",
  "scn2.up": "Przenieś {name} w górę",
  "scn2.down": "Przenieś {name} w dół",
  "scn2.archive": "Archiwizuj",
  "scn2.unarchive": "Przywróć",
  "scn2.archived": "zarchiwizowany",
  "scn2.deleteConfirm": "Usunąć {name}? Obiekty należące tylko do niego też zostaną usunięte.",
  "scn2.deleteYes": "Usuń",
  "scn2.lastOne": "Projekt zachowuje co najmniej jeden scenariusz.",
  "scn2.new": "Nowy scenariusz",
  "scn2.copyFrom": "Zacznij od obiektów z",
  "scn2.copyNone": "Bez obiektów",
  "scn2.add": "Dodaj scenariusz",
  "scn2.field": "Scenariusze",
  "scn2.mapLabel": "Scenariusz",
  "scn2.compareIntro":
    "Wskaźniki każdego scenariusza, obliczone z należących do niego obiektów. Twórz scenariusze i zarządzaj nimi w Preferencje projektu → Scenariusze.",
  "scn2.shownTag": "na mapie",
  "scn2.vsShown": "{change} wobec {name}",
};
