import type { scenariosUiEn } from "./en";

/** ja messages of project scenarios; see ./en.ts. */
export const scenariosUiJa: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "既定",
  "scn2.title": "シナリオ",
  "scn2.intro":
    "各オブジェクトは1つ以上のシナリオに属します。地図は地図レイヤーで選んだシナリオを表示します。",
  "scn2.nameOf": "{name} の名前",
  "scn2.up": "上へ",
  "scn2.down": "下へ",
  "scn2.archive": "アーカイブ",
  "scn2.unarchive": "元に戻す",
  "scn2.archived": "アーカイブ済み",
  "scn2.deleteConfirm": "{name} を削除しますか？ このシナリオだけにあるオブジェクトも削除されます。",
  "scn2.deleteYes": "削除",
  "scn2.lastOne": "最後のシナリオ",
  "scn2.new": "新しいシナリオ",
  "scn2.copyFrom": "オブジェクトのコピー元",
  "scn2.copyNone": "なし",
  "scn2.add": "シナリオを追加",
  "scn2.field": "シナリオ",
  "scn2.mapLabel": "シナリオ",
  "scn2.compareIntro": "シナリオごとの数値。シナリオはプロジェクト設定で管理します。",
  "scn2.shownTag": "地図に表示",
  "scn2.vsShown": "{name} 比 {change}",
  "scn2.runOf": "{when} の実行",
  "scn2.runOlder": "{when} の実行（最新ではない）",
  "scn2.noRun": "まだ実行なし",
  "scn2.runStale": "古い結果",
  "scn2.run": "実行",
  "scn2.runName": "{name} を実行",
  "scn2.runNote": "「実行」でそのシナリオを地図に表示して Sim Lab を開きます。",
};
