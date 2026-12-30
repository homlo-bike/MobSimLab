import type { RailGuardMessages } from "./en";

/** Rail guard messages (ko). */
export const railGuardKo = {
  "railGuard.title": "에이전트의 철도 저장",
  "railGuard.help":
    "철도를 직접 저장하는 모든 에이전트가 지켜야 하는 규칙입니다. 사람이 직접 저장하는 것은 제한되지 않으며, 변경을 검토용으로 제안하는 에이전트도 마찬가지입니다.",
  "railGuard.tracks": "보호된 선로",
  "railGuard.tracksHelp":
    "에이전트가 변경하거나 삭제할 수 없고, 그 위의 분기기를 추가·변경·삭제할 수 없는 선로 ID입니다. 쉼표로 구분하며, 비워 두면 없음입니다.",
  "railGuard.move": "한 번 저장 시 분기기 최대 이동 거리, m",
  "railGuard.moveHelp": "비워 두면 제한 없음.",
  "railGuard.cooldown": "사람이 철도를 저장한 후 대기 시간, 분",
  "railGuard.cooldownHelp":
    "사람이 저장한 후 이 시간 동안 에이전트는 철도를 저장할 수 없습니다. 비워 두면 대기 없음.",
  "railGuard.saved": "규칙을 저장했습니다.",
  "railGuard.owners": "이 규칙은 프로젝트 소유자만 변경합니다.",
  "railGuard.badTracks": "선로 ID는 쉼표로 구분한 정수입니다.",
} satisfies RailGuardMessages;
