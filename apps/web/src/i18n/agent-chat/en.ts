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
};

/** A language's agent chat messages: every key of the English ones. */
export type AgentChatMessages = Record<keyof typeof agentChatEn, string>;
