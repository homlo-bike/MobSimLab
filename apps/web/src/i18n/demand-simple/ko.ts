import type { demandSimpleEn } from "./en";

/** ko messages of the simplified demand model; see ./en.ts. */
export const demandSimpleKo: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "요약",
  "dem2.riders": "승객",
  "dem2.people": "인구",
  "dem2.jobs": "일자리",
  "dem2.trips": "평일 통행",
  "dem2.quick": "빠른 추정",
  "dem2.fromRegions": "{count}개 구역이 지역 수치를 사용합니다.",
  "dzone2.none": "아직 구역이 없습니다: Sim Lab에서 노선을 실행하세요.",
};
