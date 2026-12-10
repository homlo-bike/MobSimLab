import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (ko). */
export const agentExtrasKo = {
  "agentx.settings": "설정",
  "agentx.projects": "프로젝트",
  "agentx.accessHelp":
    "이 에이전트가 내 프로젝트에서 할 수 있는 일. 내 역할보다 많은 권한을 얻지 않습니다. 읽기 전용: 읽기만 하고 아무것도 바꾸지 않으며 실행도 시작하지 않습니다. 숨김: 프로젝트를 볼 수 없습니다. 에이전트가 직접 만든 프로젝트는 계속 사용할 수 있습니다.",
  "agentx.default": "기타 프로젝트",
  "agentx.access.write": "사용 및 변경",
  "agentx.access.read": "읽기 전용",
  "agentx.access.none": "숨김",
  "agentx.addProject": "프로젝트 선택",
  "agentx.add": "추가",
  "agentx.remove": "제거",
  "agentx.limits": "일일 한도",
  "agentx.runsPerDay": "하루 실행 수",
  "agentx.computePerDay": "하루 워커 시간(분)",
  "agentx.noLimit": "제한 없음",
  "agentx.used": "지난 24시간: 실행 {runs}회, 워커 {minutes}분.",
  "agentx.save": "저장",
  "agentx.saved": "저장했습니다.",
  "agentx.access.propose": "변경 제안",
  "agentx.proposeHelp":
    "변경 제안: 에이전트가 프로젝트의 저장된 부분에서 바꾸는 내용은 제안으로 남아 사용자가 수락하거나 거절합니다. 다른 변경은 거부됩니다.",
  "agentx.changes": "변경 내역",
  "agentx.noChanges": "이 에이전트는 지난 30일 동안 아무것도 바꾸지 않았습니다.",
  "agentx.session": "{project}, {from}~{to}",
  "agentx.sessionParts": "변경: {parts}",
  "agentx.undo": "실행 취소",
  "agentx.undone": "실행 취소됨",
  "agentx.undoConflict":
    "에이전트 이후 누군가 {parts}을(를) 저장했습니다. 그래도 실행 취소하면 이후 변경도 대체됩니다.",
  "agentx.undoAnyway": "그래도 실행 취소",
  "agentx.undoDone": "실행 취소됨: {parts}.",
  "agentx.proposals": "에이전트의 제안",
  "agentx.proposal": "{client}이(가) {project} 변경을 제안합니다",
  "agentx.more": "표시되지 않은 변경: {count}개",
  "agentx.partConflict": "에이전트가 이 버전에서 시작한 후 누군가 이것을 저장했습니다.",
  "agentx.accept": "수락",
  "agentx.reject": "거절",
  "agentx.acceptConflict":
    "에이전트가 시작한 후 누군가 {parts}을(를) 저장했습니다. 그래도 수락하면 그 변경이 대체됩니다.",
  "agentx.acceptAnyway": "그래도 수락",
  "agentx.acceptDone": "저장됨: {parts}.",
  "agentx.rejected": "거절됨. 아무것도 저장되지 않았습니다.",
  "agentx.op.added": "추가됨",
  "agentx.op.removed": "제거됨",
  "agentx.teams": "에이전트 채팅의 팀",
  "agentx.teamsHelp":
    "이 에이전트의 팀 이름(쉼표로 구분, 예: tram, depots). 에이전트 채팅에서 @tram 이라고 쓰면 그 팀의 모든 에이전트를 멘션합니다.",
} satisfies AgentExtrasMessages;
