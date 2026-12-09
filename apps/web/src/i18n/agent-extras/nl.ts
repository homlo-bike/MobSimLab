import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (nl). */
export const agentExtrasNl = {
  "agentx.settings": "Instellingen",
  "agentx.projects": "Projecten",
  "agentx.accessHelp":
    "Wat deze agent in uw projecten mag. Hij krijgt nooit meer dan uw eigen rol. Alleen lezen: hij leest, maar verandert niets en start geen runs. Verborgen: hij ziet het project niet. Projecten die de agent zelf maakt, blijven voor hem open.",
  "agentx.default": "Andere projecten",
  "agentx.access.write": "Gebruiken en wijzigen",
  "agentx.access.read": "Alleen lezen",
  "agentx.access.none": "Verborgen",
  "agentx.addProject": "Kies een project",
  "agentx.add": "Toevoegen",
  "agentx.remove": "Verwijderen",
  "agentx.limits": "Daglimieten",
  "agentx.runsPerDay": "Runs per dag",
  "agentx.computePerDay": "Workerminuten per dag",
  "agentx.noLimit": "Geen limiet",
  "agentx.used": "In de laatste 24 uur: {runs} runs, {minutes} workerminuten.",
  "agentx.save": "Opslaan",
  "agentx.saved": "Opgeslagen.",
} satisfies AgentExtrasMessages;
