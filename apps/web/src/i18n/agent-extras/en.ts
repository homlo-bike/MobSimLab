/**
 * English messages of the agent extras in Connected agents (ADR-0035, agent extras): what a connection may do, its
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
};

/** A language's agent extras messages: every key of the English ones. */
export type AgentExtrasMessages = Record<keyof typeof agentExtrasEn, string>;
