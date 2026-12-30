import type { RailGuardMessages } from "./en";

/** Rail guard messages (it). */
export const railGuardIt = {
  "railGuard.title": "Salvataggi della ferrovia da parte degli agenti",
  "railGuard.help":
    "Regole che ogni agente che salva direttamente la ferrovia deve rispettare. I salvataggi di una persona non sono mai bloccati, né gli agenti che propongono le modifiche per la revisione.",
  "railGuard.tracks": "Binari protetti",
  "railGuard.tracksHelp":
    "Id dei binari che gli agenti non possono modificare né rimuovere, né aggiungervi, modificarvi o rimuovervi un deviatoio. Separali con virgole; vuoto: nessuno.",
  "railGuard.move": "Spostamento massimo di un deviatoio per salvataggio, m",
  "railGuard.moveHelp": "Vuoto: nessun limite.",
  "railGuard.cooldown": "Pausa dopo il salvataggio della ferrovia da parte di una persona, minuti",
  "railGuard.cooldownHelp":
    "Per questo tempo dopo il salvataggio di una persona gli agenti non possono salvare la ferrovia. Vuoto: nessuna pausa.",
  "railGuard.saved": "Regole salvate.",
  "railGuard.owners": "Solo i proprietari del progetto modificano queste regole.",
  "railGuard.badTracks": "Gli id dei binari sono numeri interi separati da virgole.",
} satisfies RailGuardMessages;
