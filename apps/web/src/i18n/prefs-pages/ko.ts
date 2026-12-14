import type { prefsPagesEn } from "./en";

/** ko messages of Project preferences pages; see ./en.ts. */
export const prefsPagesKo: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "가져오기 및 내보내기",
  "prefs.spareTitle": "예비 차량",
  "prefs.spareIntro": "수단별 예비 차량, 첨두 차량 수 대비 비율.",
  "tt.tbl.blocksText":
    "각 블록은 차량 한 대의 하루로, 차고지에서 차고지까지입니다. 차량 수는 블록마다 한 대에 예비 차량을 더한 것입니다.",
  "ben.variablesShow": "변수",
  "ben.variablesTitle": "수식 변수",
};
