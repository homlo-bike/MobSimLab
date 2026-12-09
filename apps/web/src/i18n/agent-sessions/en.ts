/**
 * English messages of agent sessions (ADR-0035, migration 0035): each agent session works in one project, or is an
 * account session that only lists, creates, copies and opens projects. Merged into each language's dictionary;
 * every language has its own file next to this one.
 */
export const agentSessionsEn = {
  "session.project": "Project",
  "session.choose": "Choose a project",
  "session.account": "No project: account session",
  "session.help":
    "The agent works in this one project and reaches none of your other projects. An account session reads no project: it can only list, create, copy and open project files. To work in another project, connect a new session there.",
  "session.inProject": "Project: {project}",
  "session.accountBadge": "Account session: lists, creates, copies and opens projects only",
};

/** A language's agent session messages: every key of the English ones. */
export type AgentSessionsMessages = Record<keyof typeof agentSessionsEn, string>;
