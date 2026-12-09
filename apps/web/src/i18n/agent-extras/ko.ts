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
} satisfies AgentExtrasMessages;
