import type { VersionHistoryMessages } from "./en";

/** Version history messages (pl). */
export const versionHistoryPl = {
  "history.title": "Historia wersji",
  "history.kept":
    "Każdy zapis jest przechowywany: wszystkie z ostatnich 24 godzin, potem jeden na godzinę przez tydzień, potem jeden dziennie przez 90 dni.",
  "history.part": "Część",
  "history.version": "Wersja {n}",
  "history.current": "Bieżąca",
  "history.agent": "{name} (agent)",
  "history.stations": "Stacje: {n}",
  "history.tracks": "Tory: {n}",
  "history.km": "Km toru: {n}",
  "history.lines": "Linie: {n}",
  "history.restoredFrom": "Przywrócona z wersji {n}",
  "history.preview": "Pokaż na mapie",
  "history.restore": "Przywróć",
  "history.restored": "Wersja {n} została przywrócona jako wersja {m}.",
  "history.clash": "Ktoś przed chwilą zapisał tę część. Spróbuj ponownie.",
  "history.unsaved": "Twoje ostatnie zmiany wciąż się zapisują. Spróbuj ponownie za chwilę.",
  "history.empty": "Nie przechowano jeszcze żadnych wersji.",
  "history.more": "Pokaż starsze wersje",
  "history.previewing": "Wersja {n} z {when} jest pokazana na mapie na fioletowo. Projekt się nie zmienia.",
  "history.back": "Wróć do historii",
  "history.closePreview": "Zamknij podgląd",
  "history.bigRemoval":
    "Ta zmiana usuwa {removed} z {total} stacji, torów i rozjazdów kolei. Nie zostanie zapisana, dopóki nie wybierzesz.",
  "history.saveAnyway": "Zapisz mimo to",
  "history.deleteOlder": "Usuń starsze wersje",
  "history.deleteOlderAsk": "Usunąć wszystkie wersje oprócz bieżącej? Tego nie można cofnąć.",
  "history.deletedOlder": "Usunięto starsze wersje: {n}.",
} satisfies VersionHistoryMessages;
