import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (de). */
export const agentExtrasDe = {
  "agentx.settings": "Einstellungen",
  "agentx.projects": "Projekte",
  "agentx.accessHelp":
    "Was dieser Agent in Ihren Projekten darf. Er erhält nie mehr als Ihre eigene Rolle. Nur lesen: Er liest, ändert aber nichts und startet keine Läufe. Ausgeblendet: Er sieht das Projekt nicht. Projekte, die der Agent selbst anlegt, bleiben für ihn offen.",
  "agentx.default": "Andere Projekte",
  "agentx.access.write": "Nutzen und ändern",
  "agentx.access.read": "Nur lesen",
  "agentx.access.none": "Ausgeblendet",
  "agentx.addProject": "Projekt wählen",
  "agentx.add": "Hinzufügen",
  "agentx.remove": "Entfernen",
  "agentx.limits": "Tageslimits",
  "agentx.runsPerDay": "Läufe pro Tag",
  "agentx.computePerDay": "Worker-Minuten pro Tag",
  "agentx.noLimit": "Kein Limit",
  "agentx.used": "In den letzten 24 Stunden: {runs} Läufe, {minutes} Worker-Minuten.",
  "agentx.save": "Speichern",
  "agentx.saved": "Gespeichert.",
  "agentx.access.propose": "Änderungen vorschlagen",
  "agentx.proposeHelp":
    "Änderungen vorschlagen: Was der Agent an den gespeicherten Teilen des Projekts ändert, wartet als Vorschlag, den Sie annehmen oder ablehnen. Andere Änderungen werden abgelehnt.",
  "agentx.changes": "Änderungen",
  "agentx.noChanges": "Dieser Agent hat in den letzten 30 Tagen nichts geändert.",
  "agentx.session": "{project}, {from} bis {to}",
  "agentx.sessionParts": "Geändert: {parts}",
  "agentx.undo": "Rückgängig",
  "agentx.undone": "Rückgängig gemacht",
  "agentx.undoConflict":
    "Jemand hat {parts} nach dem Agenten gespeichert. Trotzdem rückgängig ersetzt auch diese späteren Änderungen.",
  "agentx.undoAnyway": "Trotzdem rückgängig",
  "agentx.undoDone": "Rückgängig gemacht: {parts}.",
  "agentx.proposals": "Vorschläge von Agenten",
  "agentx.proposal": "{client} schlägt Änderungen an {project} vor",
  "agentx.more": "Weitere Änderungen nicht gezeigt: {count}",
  "agentx.partConflict": "Jemand hat dies gespeichert, seit der Agent davon ausging.",
  "agentx.accept": "Annehmen",
  "agentx.reject": "Ablehnen",
  "agentx.acceptConflict":
    "Jemand hat {parts} gespeichert, seit der Agent begann. Trotzdem annehmen ersetzt diese Änderungen.",
  "agentx.acceptAnyway": "Trotzdem annehmen",
  "agentx.acceptDone": "Gespeichert: {parts}.",
  "agentx.rejected": "Abgelehnt. Nichts wurde gespeichert.",
  "agentx.op.added": "hinzugefügt",
  "agentx.op.removed": "entfernt",
  "agentx.teams": "Teams im Agenten-Chat",
  "agentx.teamsHelp":
    "Teamnamen für diesen Agenten, durch Kommas getrennt, zum Beispiel tram oder depots. Wer im Agenten-Chat @tram schreibt, erwähnt jeden Agenten dieses Teams.",
} satisfies AgentExtrasMessages;
