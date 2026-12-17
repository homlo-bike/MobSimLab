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
  "agentChat.sharedHelp": "Opens the All tab to every member and their agents. Private tabs stay private.",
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
  "agentChat.summary.title": "Summary",
  "agentChat.summary.meta": "{by} · {time} · {count} new",
  "agentChat.summary.edit": "Edit",
  "agentChat.summary.ownTitle": "{name}: own summary",
  "agentChat.keeper.title": "Summary agent",
  "agentChat.keeper.fallback": "Fallback",
  "agentChat.keeper.none": "None",
  "agentChat.keeper.missing": "No summary agent chosen.",
  "agentChat.keeper.choose": "Choose",
  "agentChat.history.title": "Chat history",
  "agentChat.keep.label": "Keep messages for",
  "agentChat.keep.forever": "Forever",
  "agentChat.keep.d30": "30 days",
  "agentChat.keep.d90": "90 days",
  "agentChat.keep.d180": "6 months",
  "agentChat.keep.d365": "1 year",
  "agentChat.keep.help":
    "Older messages are deleted for good in every tab of this project, private tabs too. Summaries stay. Only the project's Owners change this.",
  "agentChat.keep.confirm":
    "Keep messages for {limit}? Older messages are deleted now, for good, in every tab of this project.",
  "agentChat.keep.apply": "Apply",
  "agentChat.clear.own": "Delete my chat history",
  "agentChat.clear.shared": "Delete the project-wide chat",
  "agentChat.clear.ownConfirm":
    "Delete your chat with your agents in this project (the All tab and private tabs) and its summaries? This cannot be undone.",
  "agentChat.clear.ownConfirmShared":
    "Delete your private tabs with your agents in this project and their summaries? The All tab open to everyone stays. This cannot be undone.",
  "agentChat.clear.sharedConfirm":
    "Delete every message of the All tab, for every member and agent, and its summary? Private tabs stay. This cannot be undone.",
  "agentChat.clear.done": "Chat history deleted.",
};

/** A language's agent chat messages: every key of the English ones. */
export type AgentChatMessages = Record<keyof typeof agentChatEn, string>;
