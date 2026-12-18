import type { VersionHistoryMessages } from "./en";

/** Version history messages (ko). */
export const versionHistoryKo = {
  "history.title": "버전 기록",
  "history.kept":
    "모든 저장이 보관됩니다: 최근 24시간은 모두, 그 후 일주일 동안은 시간마다 하나, 그 이후 90일 동안은 하루에 하나.",
  "history.part": "부분",
  "history.version": "버전 {n}",
  "history.current": "현재",
  "history.agent": "{name} (에이전트)",
  "history.stations": "역: {n}",
  "history.tracks": "선로: {n}",
  "history.km": "선로 km: {n}",
  "history.lines": "노선: {n}",
  "history.restoredFrom": "버전 {n}에서 복원됨",
  "history.preview": "지도에서 보기",
  "history.restore": "복원",
  "history.restored": "버전 {n}을(를) 버전 {m}(으)로 복원했습니다.",
  "history.clash": "누군가 방금 이 부분을 저장했습니다. 다시 시도하세요.",
  "history.unsaved": "최근 변경 사항을 아직 저장하는 중입니다. 잠시 후 다시 시도하세요.",
  "history.empty": "아직 보관된 버전이 없습니다.",
  "history.more": "이전 버전 보기",
  "history.previewing": "{when}의 버전 {n}을(를) 지도에 보라색으로 표시합니다. 프로젝트는 바뀌지 않습니다.",
  "history.back": "기록으로 돌아가기",
  "history.closePreview": "미리 보기 닫기",
  "history.bigRemoval":
    "이 변경은 철도의 역, 선로, 분기기 {total}개 중 {removed}개를 삭제합니다. 선택할 때까지 저장되지 않습니다.",
  "history.saveAnyway": "그래도 저장",
  "history.deleteOlder": "이전 버전 삭제",
  "history.deleteOlderAsk": "현재 버전을 제외한 모든 버전을 삭제할까요? 되돌릴 수 없습니다.",
  "history.deletedOlder": "이전 버전 {n}개를 삭제했습니다.",
} satisfies VersionHistoryMessages;
