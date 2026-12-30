import type { RailGuardMessages } from "./en";

/** Rail guard messages (fr). */
export const railGuardFr = {
  "railGuard.title": "Enregistrements du ferroviaire par les agents",
  "railGuard.help":
    "Règles que tout agent qui enregistre directement le ferroviaire doit respecter. Les enregistrements d'une personne ne sont jamais retenus, ni les agents qui proposent leurs modifications pour relecture.",
  "railGuard.tracks": "Voies protégées",
  "railGuard.tracksHelp":
    "Identifiants de voies que les agents ne peuvent ni modifier ni supprimer, et sur lesquelles ils ne peuvent ni ajouter, ni modifier, ni supprimer d'aiguillage. Séparez-les par des virgules ; vide : aucune.",
  "railGuard.move": "Déplacement maximal d'un aiguillage par enregistrement, m",
  "railGuard.moveHelp": "Vide : pas de limite.",
  "railGuard.cooldown": "Pause après l'enregistrement du ferroviaire par une personne, minutes",
  "railGuard.cooldownHelp":
    "Les agents ne peuvent pas enregistrer le ferroviaire pendant ce délai après l'enregistrement d'une personne. Vide : pas de pause.",
  "railGuard.saved": "Règles enregistrées.",
  "railGuard.owners": "Seuls les propriétaires du projet modifient ces règles.",
  "railGuard.badTracks": "Les identifiants de voies sont des nombres entiers séparés par des virgules.",
} satisfies RailGuardMessages;
