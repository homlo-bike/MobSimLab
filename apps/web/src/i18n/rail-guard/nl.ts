import type { RailGuardMessages } from "./en";

/** Rail guard messages (nl). */
export const railGuardNl = {
  "railGuard.title": "Spoorwegopslagen door agenten",
  "railGuard.help":
    "Regels die elke agent die het spoor direct opslaat moet volgen. Opslagen van een persoon worden nooit tegengehouden, net als agenten die hun wijzigingen ter beoordeling voorstellen.",
  "railGuard.tracks": "Beschermde sporen",
  "railGuard.tracksHelp":
    "Spoor-id's die agenten niet mogen wijzigen of verwijderen, en waarop ze geen wissel mogen toevoegen, wijzigen of verwijderen. Scheid ze met komma's; leeg: geen.",
  "railGuard.move": "Grootste wisselverplaatsing per opslag, m",
  "railGuard.moveHelp": "Leeg: geen limiet.",
  "railGuard.cooldown": "Pauze na een spooropslag door een persoon, minuten",
  "railGuard.cooldownHelp":
    "Zo lang na de opslag door een persoon mogen agenten het spoor niet opslaan. Leeg: geen pauze.",
  "railGuard.saved": "Regels opgeslagen.",
  "railGuard.owners": "Alleen de eigenaren van het project wijzigen deze regels.",
  "railGuard.badTracks": "Spoor-id's zijn gehele getallen, gescheiden door komma's.",
} satisfies RailGuardMessages;
