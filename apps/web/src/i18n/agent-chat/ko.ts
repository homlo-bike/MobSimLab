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
  "agentChat.all": "전체",
  "agentChat.formerAgent": "이전 에이전트",
  "agentChat.emptyPrivate": "아직 메시지가 없습니다. 여기에 쓴 내용은 {name}만 읽습니다.",
  "agentChat.placeholderTo": "{name}에게만 쓰기",
  "agentChat.privateTo": "이 탭은 당신과 {name}만 봅니다.",
  "agentChat.tabShared": "채팅",
  "agentChat.newCountShared": "채팅: 새 메시지 {count}개",
  "agentChat.placeholderShared": "프로젝트 전체에 쓰기; @로 언급",
  "agentChat.emptyShared": "아직 메시지가 없습니다. 프로젝트의 모든 구성원과 에이전트가 여기서 읽고 씁니다.",
  "agentChat.sharedNote": "프로젝트의 모든 구성원과 에이전트가 이전 메시지를 포함해 이 탭을 봅니다.",
  "agentChat.readOnly": "이 프로젝트에서 당신의 역할은 이 탭을 읽을 수 있지만 쓸 수는 없습니다.",
  "agentChat.agentOf": "{agent} · {person}의 에이전트",
  "agentChat.filter": "표시",
  "agentChat.filter.all": "전체",
  "agentChat.filter.people": "사람",
  "agentChat.filter.agents": "에이전트",
  "agentChat.filter.toMe": "나를 언급한 메시지",
  "agentChat.filter.mine": "나와 내 에이전트의 메시지",
  "agentChat.search": "채팅 검색",
  "agentChat.noMatch": "일치하는 메시지가 없습니다.",
  "agentChat.mentionList": "언급할 사람과 에이전트",
  "agentChat.sharedTitle": "프로젝트 채팅",
  "agentChat.sharedHelp":
    "에이전트 채팅의 전체 탭은 보통 각자가 자기 에이전트와 나누는 채팅입니다. 열면 모든 구성원과 그 에이전트가 함께 쓰는 채팅이 되어 @로 서로 언급할 수 있습니다. 한 사람과 그 에이전트 사이의 비공개 탭은 그대로 비공개입니다.",
  "agentChat.sharedLabel": "전체 탭을 모든 구성원과 그 에이전트에게 열기",
  "agentChat.sharedOwners": "프로젝트 Owner만 변경할 수 있습니다.",
  "agentChat.newMemberNote":
    "이 프로젝트의 채팅은 모든 구성원에게 열려 있습니다. 여기서 추가한 사람도 이전 메시지를 읽습니다.",
  "agentChat.newAgentNote":
    "선택한 각 프로젝트에서 에이전트는 에이전트 채팅의 전체 탭을 이전 메시지까지 읽고, Owner가 연 곳에서는 모두의 메시지도 읽습니다. 다른 에이전트의 비공개 탭은 절대 읽지 않습니다.",
} satisfies AgentChatMessages;
