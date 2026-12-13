import type { prefsPagesEn } from "./en";

/** ko messages of Project preferences pages; see ./en.ts. */
export const prefsPagesKo: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "가져오기 및 내보내기",
  "prefs.spareTitle": "예비 차량",
  "prefs.spareIntro":
    "첨두시에 운행하는 차량 외에 예비로 보유하는 차량을 그 비율로, 수단별로 설정합니다. 표 → 시간표의 차량 대수에 포함됩니다.",
  "tt.tbl.blocksText":
    "각 운용은 차량 한 대(철도는 열차 한 편성)의 하루입니다. 차고지 출고, 각 종점에서의 회차 시간을 두고 이어지는 운행, 입고로 이루어집니다. 차량 대수는 운용마다 한 대에 프로젝트 설정의 예비 차량을 더한 것입니다.",
  "ben.variablesShow": "변수 보기",
  "ben.variablesTitle": "수식의 변수",
};
