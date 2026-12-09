import type { AgentSessionsMessages } from "./en";

/** Agent session messages (ko). */
export const agentSessionsKo = {
  "session.project": "프로젝트",
  "session.choose": "프로젝트 선택",
  "session.account": "프로젝트 없음: 계정 세션",
  "session.help":
    "에이전트는 이 프로젝트 하나에서만 작업하며 다른 프로젝트에는 접근하지 않습니다. 계정 세션은 어떤 프로젝트도 읽지 않으며, 프로젝트 파일을 나열하고 만들고 복사하고 여는 것만 할 수 있습니다. 다른 프로젝트에서 작업하려면 그곳에서 새 세션을 연결하세요.",
  "session.inProject": "프로젝트: {project}",
  "session.accountBadge": "계정 세션: 프로젝트 나열, 생성, 복사, 열기만 가능",
} satisfies AgentSessionsMessages;
