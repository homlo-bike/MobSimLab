import type { prefsPagesEn } from "./en";

/** ja messages of Project preferences pages; see ./en.ts. */
export const prefsPagesJa: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "インポートとエクスポート",
  "prefs.spareTitle": "予備車両",
  "prefs.spareIntro": "モードごとの予備車両（ピーク時車両数に対する割合）。",
  "tt.tbl.blocksText":
    "各運用は1両の1日分で、車庫から車庫までです。車両数は運用ごとに1両に予備を加えたものです。",
  "ben.variablesShow": "変数",
  "ben.variablesTitle": "数式の変数",
};
