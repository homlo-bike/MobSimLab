/**
 * English messages of agent sessions (ADR-0035, migration 0035): each agent session works in the projects its person ticked, or is an
 * account session that only lists, creates, copies and opens projects. Merged into each language's dictionary;
 * every language has its own file next to this one.
 */
export const agentSessionsEn = {
  "session.project": "Projects this agent works in",
  "session.choose": "Tick one or more projects",
  "session.account": "No project: account session",
  "session.help":
    "The agent works only in the projects you tick and reaches none of your others. An account session reads no project: it can only list, create, copy and open project files.",
  "session.inProject": "Projects: {projects}",
  "session.accountBadge": "Account session: lists, creates, copies and opens projects only",
};

/** A language's agent session messages: every key of the English ones. */
export type AgentSessionsMessages = Record<keyof typeof agentSessionsEn, string>;
