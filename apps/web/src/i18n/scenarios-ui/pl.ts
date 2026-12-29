import type { scenariosUiEn } from "./en";

/** pl messages of project scenarios; see ./en.ts. */
export const scenariosUiPl: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Domyślny",
  "scn2.title": "Scenariusze",
  "scn2.intro":
    "Każdy obiekt należy do jednego lub kilku scenariuszy. Mapa pokazuje scenariusz wybrany w Warstwach.",
  "scn2.nameOf": "Nazwa: {name}",
  "scn2.up": "W górę",
  "scn2.down": "W dół",
  "scn2.archive": "Archiwizuj",
  "scn2.unarchive": "Przywróć",
  "scn2.archived": "Zarchiwizowany",
  "scn2.deleteConfirm": "Usunąć {name}? Obiekty tylko w nim też zostaną usunięte.",
  "scn2.deleteYes": "Usuń",
  "scn2.lastOne": "Ostatni scenariusz",
  "scn2.new": "Nowy scenariusz",
  "scn2.copyFrom": "Kopiuj obiekty z",
  "scn2.copyNone": "Brak",
  "scn2.add": "Dodaj scenariusz",
  "scn2.field": "Scenariusze",
  "scn2.mapLabel": "Scenariusz",
  "scn2.compareIntro": "Dane każdego scenariusza. Scenariuszami zarządzaj w ustawieniach projektu.",
  "scn2.shownTag": "Na mapie",
  "scn2.vsShown": "{change} wobec {name}",
  "scn2.runOf": "Przebieg z {when}",
  "scn2.runOlder": "Przebieg z {when} (nie najnowszy)",
  "scn2.noRun": "Brak przebiegu",
  "scn2.runStale": "Nieaktualny",
  "scn2.run": "Uruchom",
  "scn2.runName": "Uruchom {name}",
  "scn2.runNote": "Uruchom otwiera Sim Lab z tym scenariuszem na mapie.",
};
