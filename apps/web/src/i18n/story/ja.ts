import type { storyEn } from "./en";

/** ja messages of the story map (#290); see ./en.ts. */
export const storyJa: Record<keyof typeof storyEn, string> = {
  "tab.story": "ストーリー",
  "drawing.story": "ストーリーマップ",
  "story.title": "ストーリーマップ",
  "story.intro":
    "プロジェクトを物語として伝えます。各章は地図をある場所へ動かし、選んだレイヤーと文章を表示します。議会や市民に全画面で発表できます。",
  "story.introView":
    "プロジェクトの物語を順に見ます。各章は地図を動かし、その文章を表示します。全画面で発表できます。",
  "story.present": "発表",
  "story.add": "章を追加",
  "story.full": "物語の章は最大 {n} 章です。",
  "story.newTitle": "第 {n} 章",
  "story.untitled": "無題の章",
  "story.empty": "このプロジェクトにはまだ物語がありません。",
  "story.emptyEdit":
    "まだ章がありません。物語の始まる場所へ地図を動かし、地図レイヤーでレイヤーを選んでから章を追加してください。",
  "story.chapters": "章",
  "story.edit": "章",
  "story.chapter": "章",
  "story.chapterTitle": "タイトル",
  "story.text": "本文",
  "story.textHint": "空行を入れると新しい段落になります。",
  "story.useView": "いまの地図の表示を使う",
  "story.clearView": "Clear map view",
  "story.layersHint": "章を開いている間は、地図レイヤーでその章が表示するレイヤーを設定します。",
  "story.moveUp": "上へ",
  "story.moveDown": "下へ",
  "story.delete": "削除",
  "story.confirmDelete": "章「{name}」を削除しますか?",
  "story.stop": "発表を終了",
  "story.counter": "{total} 章中 {n} 章",
  "story.previous": "前へ",
  "story.next": "次へ",
  "story.end": "終了",
};
