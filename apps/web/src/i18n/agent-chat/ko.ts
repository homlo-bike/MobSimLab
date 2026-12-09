import type { AgentChatMessages } from "./en";

/** Agent chat messages (ko). */
export const agentChatKo = {
  "agentChat.tab": "에이전트",
  "agentChat.empty":
    "아직 메시지가 없습니다. 이 프로젝트에서 당신을 위해 일하는 에이전트가 여기에 쓰고 당신이 쓴 글을 읽습니다.",
  "agentChat.placeholder": "이 프로젝트의 에이전트에게 쓰기",
  "agentChat.send": "보내기",
  "agentChat.you": "나",
  "agentChat.private": "이 채팅은 당신과 이 프로젝트의 당신 에이전트만 볼 수 있습니다.",
  "agentChat.newCount": "에이전트: 새 메시지 {count}개",
} satisfies AgentChatMessages;
