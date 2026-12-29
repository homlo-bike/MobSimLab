import type { scenariosUiEn } from "./en";

/** ko messages of project scenarios; see ./en.ts. */
export const scenariosUiKo: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "기본",
  "scn2.title": "시나리오",
  "scn2.intro":
    "모든 객체는 하나 이상의 시나리오에 속합니다. 지도는 지도 레이어에서 고른 시나리오를 보여 줍니다.",
  "scn2.nameOf": "{name} 이름",
  "scn2.up": "위로",
  "scn2.down": "아래로",
  "scn2.archive": "보관",
  "scn2.unarchive": "복원",
  "scn2.archived": "보관됨",
  "scn2.deleteConfirm": "{name}을(를) 삭제할까요? 이 시나리오에만 있는 객체도 삭제됩니다.",
  "scn2.deleteYes": "삭제",
  "scn2.lastOne": "마지막 시나리오",
  "scn2.new": "새 시나리오",
  "scn2.copyFrom": "객체 복사 원본",
  "scn2.copyNone": "없음",
  "scn2.add": "시나리오 추가",
  "scn2.field": "시나리오",
  "scn2.mapLabel": "시나리오",
  "scn2.compareIntro": "시나리오별 수치. 시나리오는 프로젝트 환경설정에서 관리합니다.",
  "scn2.shownTag": "지도에 표시",
  "scn2.vsShown": "{name} 대비 {change}",
  "scn2.runOf": "{when} 실행",
  "scn2.runOlder": "{when} 실행(최신 아님)",
  "scn2.noRun": "아직 실행 없음",
  "scn2.runStale": "오래됨",
  "scn2.run": "실행",
  "scn2.runName": "{name} 실행",
  "scn2.runNote": "'실행'은 해당 시나리오를 지도에 표시하고 Sim Lab을 엽니다.",
};
