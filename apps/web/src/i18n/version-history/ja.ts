import type { VersionHistoryMessages } from "./en";

/** Version history messages (ja). */
export const versionHistoryJa = {
  "history.title": "バージョン履歴",
  "history.kept":
    "保存はすべて残ります：直近 24 時間はすべて、その後 1 週間は 1 時間ごとに 1 つ、それ以降 90 日間は 1 日ごとに 1 つ。",
  "history.part": "部分",
  "history.version": "バージョン {n}",
  "history.current": "現在",
  "history.agent": "{name}（エージェント）",
  "history.stations": "駅：{n}",
  "history.tracks": "線路：{n}",
  "history.km": "線路キロ：{n}",
  "history.lines": "路線：{n}",
  "history.restoredFrom": "バージョン {n} から復元",
  "history.preview": "地図で表示",
  "history.restore": "復元",
  "history.restored": "バージョン {n} をバージョン {m} として復元しました。",
  "history.clash": "誰かがたった今この部分を保存しました。もう一度お試しください。",
  "history.unsaved": "最新の変更はまだ保存中です。少し待ってからもう一度お試しください。",
  "history.empty": "まだ残っているバージョンはありません。",
  "history.more": "古いバージョンを表示",
  "history.previewing": "{when} のバージョン {n} を地図に紫色で表示しています。プロジェクトは変わりません。",
  "history.back": "履歴に戻る",
  "history.closePreview": "プレビューを閉じる",
  "history.bigRemoval":
    "この変更は鉄道の駅・線路・分岐器 {total} 個のうち {removed} 個を削除します。選ぶまで保存されません。",
  "history.saveAnyway": "それでも保存",
  "history.deleteOlder": "古いバージョンを削除",
  "history.deleteOlderAsk": "現在のバージョン以外をすべて削除しますか？元に戻せません。",
  "history.deletedOlder": "古いバージョンを {n} 件削除しました。",
} satisfies VersionHistoryMessages;
