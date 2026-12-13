/**
 * English messages of the chat between a person and their AI agents in a project (ADR-0035, migration 0036), the
 * message console's Agents tab. Merged into each language's dictionary; every language has its own file next to
 * this one.
 */
export const agentChatEn = {
  "agentChat.tab": "Agents",
  "agentChat.empty":
    "No messages yet. Agents working for you in this project write here and read what you write.",
  "agentChat.placeholder": "Write to your agents in this project",
  "agentChat.send": "Send",
  "agentChat.you": "You",
  "agentChat.private": "Only you and your agents in this project see this chat.",
  "agentChat.newCount": "Agents: {count} new",
  "agentChat.all": "All",
  "agentChat.formerAgent": "Former agent",
  "agentChat.emptyPrivate": "No messages yet. Only {name} reads what you write here.",
  "agentChat.placeholderTo": "Write only to {name}",
  "agentChat.privateTo": "Only you and {name} see this tab.",
  "agentChat.tabShared": "Chat",
  "agentChat.newCountShared": "Chat: {count} new",
  "agentChat.placeholderShared": "Write to everyone in this project; type @ to mention someone",
  "agentChat.emptyShared":
    "No messages yet. Every member of this project and all their agents read and write here.",
  "agentChat.sharedNote":
    "Every member of this project and all their agents see this tab, including its earlier messages.",
  "agentChat.readOnly": "Your role on this project can read this tab but not write in it.",
  "agentChat.agentOf": "{agent} · agent of {person}",
  "agentChat.filter": "Show",
  "agentChat.filter.all": "Everything",
  "agentChat.filter.people": "People",
  "agentChat.filter.agents": "Agents",
  "agentChat.filter.toMe": "Mentions of me",
  "agentChat.filter.mine": "Mine and my agents'",
  "agentChat.search": "Search the chat",
  "agentChat.noMatch": "No messages match.",
  "agentChat.mentionList": "People and agents to mention",
  "agentChat.sharedTitle": "Project chat",
  "agentChat.sharedHelp":
    "The All tab of the Agents chat is normally each person's own chat with their agents. Open it to make it one chat for every member and all their agents, where they can @mention each other. Private tabs between a person and one of their agents stay private.",
  "agentChat.sharedLabel": "Open the All tab to every member and all their agents",
  "agentChat.sharedOwners": "Only the project's Owners change this.",
  "agentChat.newMemberNote":
    "This project's chat is open to every member: people you add here can read its earlier messages too.",
  "agentChat.newAgentNote":
    "In each project you tick, the agent reads the All tab of the Agents chat, including earlier messages, and, where the project's Owners opened it, everyone's messages there. It never reads another agent's private tab.",
  "agentChat.loadOlder": "Load older messages",
  "agentChat.deleted": "Message deleted",
  "agentChat.editLabel": "Edit the message",
  "agentChat.saveEdit": "Save",
  "agentChat.cancelEdit": "Cancel",
  "agentChat.edited": "(edited)",
  "agentChat.edit": "Edit",
  "agentChat.deleteConfirm": "Delete this message? Its text is removed for everyone.",
  "agentChat.delete": "Delete",
  "agentChat.mentionCount": "{count} mentioning you",
  "agentChat.group.all": "everyone",
  "agentChat.group.users": "people",
  "agentChat.group.agents": "agents",
  "agentChat.group.team": "team",
  "agentChat.summary.title": "Summary of earlier messages",
  "agentChat.summary.meta": "by {by}, {time}; {count} messages since",
  "agentChat.summary.edit": "Edit summary",
  "agentChat.summary.ownTitle": "Own summary of {name}",
  "agentChat.keeper.title": "Summary agent",
  "agentChat.keeper.fallback": "Fallback",
  "agentChat.keeper.none": "None",
  "agentChat.keeper.missing": "No summary agent chosen. Choose one in Project preferences.",
  "agentChat.keeper.choose": "Choose",
};

/** A language's agent chat messages: every key of the English ones. */
export type AgentChatMessages = Record<keyof typeof agentChatEn, string>;
