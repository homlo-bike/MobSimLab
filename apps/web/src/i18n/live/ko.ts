import type { LiveMessages } from "./en";

/** Presence and live change messages (ko). */
export const liveKo = {
  "live.title": "이 프로젝트에 함께 있는 사람",
  "live.people": "이 프로젝트에 함께 있는 사람: {count}",
  "live.selected": "선택: {object}",
  "live.agentFor": "{client}, {name}의 에이전트",
  "live.agentTool": "마지막 도구: {tool}",
  "live.goTo": "{name}님이 작업 중인 곳으로 이동",
  "live.otherData": "프로젝트 데이터",
  "live.changed": "{who} 님이 새 버전을 저장했습니다({drawing}). 지금 그 버전이 표시됩니다.",
} satisfies LiveMessages;
