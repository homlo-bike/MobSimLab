import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (ja). */
export const dataLimitsJa = {
  "dl.tab": "データ上限",
  "dl.intro":
    "プロジェクト範囲、その地図データ、アップロードするファイルの最大サイズです。変更は再起動なしですぐに反映され、メモリやタイムアウトなどサーバー自体を守る上限はサーバー設定に残ります。",
  "dl.osmMaxAreaKm2": "OSM 取り込み範囲",
  "dl.osmPbfMaxMb": "OSM ファイルサイズ",
  "dl.areaMaxMb": "プロジェクト範囲データ",
  "dl.demMaxAreaKm2": "標高取り込み範囲",
  "dl.demUploadMaxMb": "標高ファイルサイズ",
  "dl.populationMaxAreaKm2": "人口取り込み範囲",
  "dl.populationUploadMb": "人口ファイルサイズ",
  "dl.mslabMaxMb": "プロジェクトファイルサイズ",
  "dl.unitKm2": "km²",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "適用中：{value} {unit}（ここで設定）。",
  "dl.inForceDefault": "適用中：{value} {unit}（サーバーの既定値）。",
  "dl.serverDefault": "サーバーの既定値：{value}（{env}）。",
  "dl.range": "許容範囲：{min}～{max}。",
  "dl.emptyHint":
    "空欄にするとサーバーの既定値を使います。国全体を詳細すべてで扱うと数十 GB が必要です。回廊は「幹線道路と鉄道のみ」で描いてください。",
} satisfies DataLimitsMessages;
