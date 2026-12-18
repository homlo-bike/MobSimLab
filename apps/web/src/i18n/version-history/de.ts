import type { VersionHistoryMessages } from "./en";

/** Version history messages (de). */
export const versionHistoryDe = {
  "history.title": "Versionsverlauf",
  "history.kept":
    "Jedes Speichern wird aufbewahrt: alles der letzten 24 Stunden, dann eine pro Stunde für eine Woche, dann eine pro Tag für 90 Tage.",
  "history.part": "Teil",
  "history.version": "Version {n}",
  "history.current": "Aktuell",
  "history.agent": "{name} (Agent)",
  "history.stations": "Stationen: {n}",
  "history.tracks": "Gleise: {n}",
  "history.km": "Gleis-km: {n}",
  "history.lines": "Linien: {n}",
  "history.restoredFrom": "Wiederhergestellt aus Version {n}",
  "history.preview": "Auf der Karte ansehen",
  "history.restore": "Wiederherstellen",
  "history.restored": "Version {n} wurde als Version {m} wiederhergestellt.",
  "history.clash": "Jemand hat diesen Teil gerade gespeichert. Versuchen Sie es noch einmal.",
  "history.unsaved": "Ihre letzten Änderungen werden noch gespeichert. Versuchen Sie es gleich noch einmal.",
  "history.empty": "Noch keine Versionen aufbewahrt.",
  "history.more": "Ältere Versionen zeigen",
  "history.previewing":
    "Version {n} vom {when} wird violett auf der Karte gezeigt. Das Projekt bleibt unverändert.",
  "history.back": "Zurück zum Verlauf",
  "history.closePreview": "Vorschau schließen",
  "history.bigRemoval":
    "Diese Änderung entfernt {removed} der {total} Stationen, Gleise und Weichen der Bahn. Sie wird erst gespeichert, wenn Sie wählen.",
  "history.saveAnyway": "Trotzdem speichern",
  "history.deleteOlder": "Ältere Versionen löschen",
  "history.deleteOlderAsk":
    "Alle Versionen außer der aktuellen löschen? Das kann nicht rückgängig gemacht werden.",
  "history.deletedOlder": "{n} ältere Versionen wurden gelöscht.",
} satisfies VersionHistoryMessages;
