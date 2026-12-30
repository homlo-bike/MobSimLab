import type { RailGuardMessages } from "./en";

/** Rail guard messages (pl). */
export const railGuardPl = {
  "railGuard.title": "Zapisy kolei przez agentów",
  "railGuard.help":
    "Zasady, których musi przestrzegać każdy agent zapisujący kolej bezpośrednio. Zapisy osoby nigdy nie są wstrzymywane, podobnie agenci, którzy proponują zmiany do przeglądu.",
  "railGuard.tracks": "Chronione tory",
  "railGuard.tracksHelp":
    "Identyfikatory torów, których agenci nie mogą zmieniać ani usuwać, ani dodawać, zmieniać lub usuwać na nich rozjazdów. Rozdziel przecinkami; puste: brak.",
  "railGuard.move": "Największe przesunięcie rozjazdu w jednym zapisie, m",
  "railGuard.moveHelp": "Puste: bez limitu.",
  "railGuard.cooldown": "Przerwa po zapisie kolei przez osobę, minuty",
  "railGuard.cooldownHelp":
    "Przez tyle czasu po zapisie osoby agenci nie mogą zapisywać kolei. Puste: bez przerwy.",
  "railGuard.saved": "Zasady zapisane.",
  "railGuard.owners": "Tylko właściciele projektu zmieniają te zasady.",
  "railGuard.badTracks": "Identyfikatory torów to liczby całkowite oddzielone przecinkami.",
} satisfies RailGuardMessages;
