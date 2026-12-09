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
} satisfies AgentExtrasMessages;
