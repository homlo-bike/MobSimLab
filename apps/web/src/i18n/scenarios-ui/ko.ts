import type { scenariosUiEn } from "./en";

/** ko messages of project scenarios; see ./en.ts. */
export const scenariosUiKo: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "기본",
  "scn2.title": "시나리오",
  "scn2.intro":
    "각 시나리오는 프로젝트의 한 단계입니다. 각 객체는 설정에서 선택한 하나 이상의 시나리오에 속하므로 무엇도 두 번 그릴 필요가 없습니다. 지도, 도구, 표는 지도 레이어에서 고른 시나리오를 보여 주며 새 객체는 그 시나리오에 들어갑니다.",
  "scn2.nameOf": "{name} 이름",
  "scn2.up": "{name} 위로",
  "scn2.down": "{name} 아래로",
  "scn2.archive": "보관",
  "scn2.unarchive": "복원",
  "scn2.archived": "보관됨",
  "scn2.deleteConfirm": "{name}을(를) 삭제할까요? 이 시나리오에만 속한 객체도 삭제됩니다.",
  "scn2.deleteYes": "삭제",
  "scn2.lastOne": "프로젝트에는 시나리오가 하나 이상 남습니다.",
  "scn2.new": "새 시나리오",
  "scn2.copyFrom": "다음 시나리오의 객체로 시작",
  "scn2.copyNone": "객체 없음",
  "scn2.add": "시나리오 추가",
  "scn2.field": "시나리오",
  "scn2.mapLabel": "시나리오",
  "scn2.compareIntro":
    "각 시나리오에 속한 객체로 계산한 수치입니다. 시나리오는 프로젝트 설정 → 시나리오에서 만들고 관리합니다.",
  "scn2.shownTag": "지도에 표시",
  "scn2.vsShown": "{name} 대비 {change}",
};
