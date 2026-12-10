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
  "agentx.access.propose": "Wijzigingen voorstellen",
  "agentx.proposeHelp":
    "Wijzigingen voorstellen: wat de agent aan de opgeslagen delen van het project verandert, wacht als voorstel dat u accepteert of afwijst. Andere wijzigingen worden geweigerd.",
  "agentx.changes": "Wijzigingen",
  "agentx.noChanges": "Deze agent heeft de laatste 30 dagen niets gewijzigd.",
  "agentx.session": "{project}, {from} tot {to}",
  "agentx.sessionParts": "Gewijzigd: {parts}",
  "agentx.undo": "Ongedaan maken",
  "agentx.undone": "Ongedaan gemaakt",
  "agentx.undoConflict":
    "Iemand heeft {parts} na de agent opgeslagen. Toch ongedaan maken vervangt ook die latere wijzigingen.",
  "agentx.undoAnyway": "Toch ongedaan maken",
  "agentx.undoDone": "Ongedaan gemaakt: {parts}.",
  "agentx.proposals": "Voorstellen van agents",
  "agentx.proposal": "{client} stelt wijzigingen in {project} voor",
  "agentx.more": "Meer wijzigingen niet getoond: {count}",
  "agentx.partConflict": "Iemand heeft dit opgeslagen sinds de agent ervan uitging.",
  "agentx.accept": "Accepteren",
  "agentx.reject": "Afwijzen",
  "agentx.acceptConflict":
    "Iemand heeft {parts} opgeslagen sinds de agent begon. Toch accepteren vervangt die wijzigingen.",
  "agentx.acceptAnyway": "Toch accepteren",
  "agentx.acceptDone": "Opgeslagen: {parts}.",
  "agentx.rejected": "Afgewezen. Er is niets opgeslagen.",
  "agentx.op.added": "toegevoegd",
  "agentx.op.removed": "verwijderd",
  "agentx.teams": "Teams in de agentchat",
  "agentx.teamsHelp":
    "Teamnamen voor deze agent, gescheiden door komma's, zoals tram of depots. Wie @tram schrijft in de agentchat, noemt elke agent in dat team.",
} satisfies AgentExtrasMessages;
