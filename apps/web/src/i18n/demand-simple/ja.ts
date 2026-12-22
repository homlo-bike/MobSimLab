import type { demandSimpleEn } from "./en";

/** ja messages of the simplified demand model; see ./en.ts. */
export const demandSimpleJa: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "概要",
  "dem2.riders": "乗客",
  "dem2.people": "人口",
  "dem2.jobs": "雇用",
  "dem2.trips": "平日のトリップ",
  "dem2.quick": "簡易推計",
  "dem2.fromRegions": "{count} ゾーンが地域の数値を使っています。",
  "dzone2.none": "ゾーンはまだありません。路線を公開してください。",
  "dem2.quickRun": "簡易実行",
  "dem2.quickDone": "{when} の簡易実行。",
  "dem2.quickNote":
    "{zones} 個の大きめのゾーンでの簡易実行（評価用の便益なし）：利用者数のおおよその目安です。プロジェクトの利用者数には通常の実行を使ってください。",
  "dem2.quickTag": "、簡易実行",
};
