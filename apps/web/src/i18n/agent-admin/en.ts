/**
 * English messages of agents Admins set up for people (ADR-0035, migration 0037): Administration → Agents, and the
 * offers in Connected agents. Merged into each language's dictionary; every language has its own file next to this
 * one.
 */
export const agentAdminEn = {
  "agentAdmin.tab": "Agents",
  "agentAdmin.connectedTitle": "Connected agents",
  "agentAdmin.noneConnected": "No agents are connected.",
  "agentAdmin.colAgent": "Agent",
  "agentAdmin.colPerson": "Belongs to",
  "agentAdmin.colProjects": "Projects",
  "agentAdmin.colScopes": "Scopes",
  "agentAdmin.colLastUsed": "Last used",
  "agentAdmin.colSetUpBy": "Set up by",
  "agentAdmin.colFor": "For",
  "agentAdmin.colAnswers": "Answers",
  "agentAdmin.byPerson": "Its person",
  "agentAdmin.byForGroup": "{who}, for the group {group}",
  "agentAdmin.createTitle": "Set up an agent for a person or a group",
  "agentAdmin.createHelp":
    "Each person accepts it in Connected agents, chooses the projects it works in and gets its token there. You never see the token, and the agent can do only what its person may do.",
  "agentAdmin.forWhom": "Who it is for",
  "agentAdmin.forPerson": "A person",
  "agentAdmin.forGroup": "A group",
  "agentAdmin.choosePerson": "Choose a person",
  "agentAdmin.groupName": "Group name from the sign-in provider",
  "agentAdmin.groupHelp":
    "Everyone in this sign-in provider group is offered their own copy, including people who join the group later.",
  "agentAdmin.create": "Set up",
  "agentAdmin.created": "Set up. It waits for {who} to accept it.",
  "agentAdmin.createdGroup": "Set up. It waits for the people in {group} to accept it.",
  "agentAdmin.setUpTitle": "Agents set up by Admins",
  "agentAdmin.noneSetUp": "No agents have been set up yet.",
  "agentAdmin.days": "Token lifetime in days: {days}",
  "agentAdmin.group": "Group {group}",
  "agentAdmin.waiting": "Waiting",
  "agentAdmin.answers": "Accepted: {accepted}, declined: {declined}",
  "agentOffer.title": "Agents set up for you",
  "agentOffer.from": "Set up by {who}",
  "agentOffer.fromGroup": "Set up by {who} for the group {group}",
  "agentOffer.details": "Scopes: {scopes}. Token lifetime in days: {days}.",
  "agentOffer.accept": "Accept",
  "agentOffer.decline": "Decline",
  "agentOffer.confirm": "Accept and show the token",
  "bulk.selectAll": "Select all",
  "bulk.select": "Select {name}",
  "bulk.selected": "Selected: {count}",
  "bulk.delete": "Delete selected",
  "bulk.deleteUsers": "Delete the selected people ({count})? They can no longer sign in.",
  "bulk.disconnect": "Disconnect selected",
  "bulk.disconnectAgents":
    "Disconnect the selected agents ({count})? They stop at once and need a new connection.",
  "bulk.revoke": "Revoke selected",
  "bulk.revokeTokens": "Revoke the selected tokens ({count})? Scripts using them stop working at once.",
  "bulk.reason": "Reason for the audit log (optional)",
};

/** A language's messages for agents Admins set up: every key of the English ones. */
export type AgentAdminMessages = Record<keyof typeof agentAdminEn, string>;
