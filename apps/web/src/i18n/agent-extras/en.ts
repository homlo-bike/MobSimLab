/**
 * English messages of the agent extras in Connected agents (ADR-0035 §9): what a connection may do, its
 * changes with undo, and its proposals. Merged into each language's dictionary; every language has its own
 * file next to this one.
 */
export const agentExtrasEn = {
  "agentx.settings": "Settings",
  "agentx.projects": "Projects",
  "agentx.accessHelp":
    "What this agent may do in your projects. It never gets more than your own role. Read only: it reads, but changes nothing and starts no runs. Hidden: it does not see the project. Projects the agent makes itself stay open to it.",
  "agentx.default": "Other projects",
  "agentx.access.write": "Use and change",
  "agentx.access.read": "Read only",
  "agentx.access.none": "Hidden",
  "agentx.addProject": "Choose a project",
  "agentx.add": "Add",
  "agentx.remove": "Remove",
  "agentx.limits": "Daily limits",
  "agentx.runsPerDay": "Runs a day",
  "agentx.computePerDay": "Worker minutes a day",
  "agentx.noLimit": "No limit",
  "agentx.used": "In the last 24 hours: {runs} runs, {minutes} worker minutes.",
  "agentx.save": "Save",
  "agentx.saved": "Saved.",
  "agentx.access.propose": "Propose changes",
  "agentx.proposeHelp":
    "Propose changes: what the agent changes in the project's saved parts waits as a proposal for you to accept or reject. Other changes are refused.",
  "agentx.changes": "Changes",
  "agentx.noChanges": "This agent changed nothing in the last 30 days.",
  "agentx.session": "{project}, {from} to {to}",
  "agentx.sessionParts": "Changed: {parts}",
  "agentx.undo": "Undo",
  "agentx.undone": "Undone",
  "agentx.undoConflict":
    "Someone saved {parts} after the agent. Undo anyway also replaces those later changes.",
  "agentx.undoAnyway": "Undo anyway",
  "agentx.undoDone": "Undone: {parts}.",
  "agentx.proposals": "Proposals from agents",
  "agentx.proposal": "{client} proposes changes to {project}",
  "agentx.more": "More changes not shown: {count}",
  "agentx.partConflict": "Someone saved this since the agent started from it.",
  "agentx.accept": "Accept",
  "agentx.reject": "Reject",
  "agentx.acceptConflict":
    "Someone saved {parts} since the agent started. Accept anyway replaces those changes.",
  "agentx.acceptAnyway": "Accept anyway",
  "agentx.acceptDone": "Saved: {parts}.",
  "agentx.rejected": "Rejected. Nothing was saved.",
  "agentx.op.added": "added",
  "agentx.op.removed": "removed",
  "agentx.teams": "Teams in the agents chat",
  "agentx.teamsHelp":
    "Team names for this agent, separated by commas, such as tram or depots. Writing @tram in the Agents chat mentions every agent in that team.",
};

/** A language's agent extras messages: every key of the English ones. */
export type AgentExtrasMessages = Record<keyof typeof agentExtrasEn, string>;
