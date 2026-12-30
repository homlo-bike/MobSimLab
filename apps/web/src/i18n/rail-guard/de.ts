import type { RailGuardMessages } from "./en";

/** Rail guard messages (de). */
export const railGuardDe = {
  "railGuard.title": "Bahnspeicherungen durch Agenten",
  "railGuard.help":
    "Regeln, die jeder Agent einhalten muss, der die Bahn direkt speichert. Eigene Speicherungen einer Person sind nie betroffen, ebenso wenig Agenten, die ihre Änderungen zur Prüfung vorschlagen.",
  "railGuard.tracks": "Geschützte Gleise",
  "railGuard.tracksHelp":
    "Gleis-IDs, die Agenten weder ändern noch entfernen dürfen und auf denen sie keine Weiche hinzufügen, ändern oder entfernen dürfen. Durch Kommas trennen; leer: keine.",
  "railGuard.move": "Größte Weichenverschiebung pro Speicherung, m",
  "railGuard.moveHelp": "Leer: keine Grenze.",
  "railGuard.cooldown": "Pause nach der Bahnspeicherung einer Person, Minuten",
  "railGuard.cooldownHelp":
    "So lange nach der Speicherung einer Person dürfen Agenten die Bahn nicht speichern. Leer: keine Pause.",
  "railGuard.saved": "Regeln gespeichert.",
  "railGuard.owners": "Nur die Eigentümer des Projekts ändern diese Regeln.",
  "railGuard.badTracks": "Gleis-IDs sind ganze Zahlen, durch Kommas getrennt.",
} satisfies RailGuardMessages;
