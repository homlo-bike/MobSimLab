/**
 * English messages of the guard rules for agents' railway saves (Project preferences, apps/web/src/features/rail-guard).
 * Merged into each language's dictionary; every language has its own file next to this one.
 */
export const railGuardEn = {
  "railGuard.title": "Agents' railway saves",
  "railGuard.help":
    "Rules that every agent saving the railway directly must keep. A person's own saves are never held, nor are agents that propose their changes for review.",
  "railGuard.tracks": "Protected tracks",
  "railGuard.tracksHelp":
    "Track ids that agents may not change or remove, nor add, change or remove a switch on. Separate them with commas; empty: none.",
  "railGuard.move": "Most switch move",
  "railGuard.moveHelp": "How far one save may move a switch, in metres. Empty: no limit.",
  "railGuard.cooldown": "Pause after edits",
  "railGuard.cooldownHelp":
    "Minutes after a person saves the railway during which agents may not save it. Empty: no pause.",
  "railGuard.saved": "Rules saved.",
  "railGuard.owners": "Only the project's Owners change these rules.",
  "railGuard.badTracks": "Track ids are whole numbers separated by commas.",
};

/** A language's rail guard messages: every key of the English ones. */
export type RailGuardMessages = Record<keyof typeof railGuardEn, string>;
