import type { scenariosUiEn } from "./en";

/** ja messages of project scenarios; see ./en.ts. */
export const scenariosUiJa: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "既定",
  "scn2.title": "シナリオ",
  "scn2.intro":
    "各シナリオはプロジェクトの1つの段階です。各オブジェクトは設定でチェックした1つ以上のシナリオに属するので、何も二重に描く必要はありません。地図、ツール、表は地図レイヤーで選んだシナリオを表示し、新しいオブジェクトはそのシナリオに入ります。",
  "scn2.nameOf": "{name} の名前",
  "scn2.up": "{name} を上へ",
  "scn2.down": "{name} を下へ",
  "scn2.archive": "アーカイブ",
  "scn2.unarchive": "元に戻す",
  "scn2.archived": "アーカイブ済み",
  "scn2.deleteConfirm": "{name} を削除しますか？ これだけに属するオブジェクトも削除されます。",
  "scn2.deleteYes": "削除する",
  "scn2.lastOne": "プロジェクトには少なくとも1つのシナリオが残ります。",
  "scn2.new": "新しいシナリオ",
  "scn2.copyFrom": "次のシナリオのオブジェクトから開始",
  "scn2.copyNone": "オブジェクトなし",
  "scn2.add": "シナリオを追加",
  "scn2.field": "シナリオ",
  "scn2.mapLabel": "シナリオ",
  "scn2.compareIntro":
    "各シナリオの数値。そのシナリオに属するオブジェクトから算出します。シナリオの作成と管理はプロジェクト設定 → シナリオで行います。",
  "scn2.shownTag": "地図上",
  "scn2.vsShown": "{name} 比 {change}",
};
