import type { prefsPagesEn } from "./en";

/** ja messages of Project preferences pages; see ./en.ts. */
export const prefsPagesJa: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "インポートとエクスポート",
  "prefs.spareTitle": "予備車両",
  "prefs.spareIntro":
    "ピーク時に運行する車両に加えて予備として保有する車両。モードごとに、その割合で設定します。表 → 時刻表の車両数に含まれます。",
  "tt.tbl.blocksText":
    "各運用は1台の車両（鉄道では1編成）の1日です。車庫からの出庫、各終点での折返し時間を挟んだ一連の運行、入庫からなります。車両数は運用ごとに1台と、プロジェクト設定で定めた予備車両です。",
  "ben.variablesShow": "変数を表示",
  "ben.variablesTitle": "数式の変数",
};
