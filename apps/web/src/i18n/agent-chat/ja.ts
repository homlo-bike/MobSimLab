import type { AgentChatMessages } from "./en";

/** Agent chat messages (ja). */
export const agentChatJa = {
  "agentChat.tab": "エージェント",
  "agentChat.empty":
    "まだメッセージはありません。このプロジェクトであなたのために作業するエージェントがここに書き、あなたの書いたことを読みます。",
  "agentChat.placeholder": "このプロジェクトのエージェントに書く",
  "agentChat.send": "送信",
  "agentChat.you": "あなた",
  "agentChat.private": "このチャットを見られるのは、あなたとこのプロジェクトのあなたのエージェントだけです。",
  "agentChat.newCount": "エージェント：新着 {count} 件",
} satisfies AgentChatMessages;
