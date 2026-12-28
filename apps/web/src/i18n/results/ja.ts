import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (ja). */
export const resultsJa = {
  "results.saved": "プロジェクトに保存済み。",
  "results.savedAt": "プロジェクトに保存済み（{when} に計算）。",
  "results.stale": "古くなっています：計算後に依存する内容が変更されました。",
  "results.staleAt": "古くなっています：{when} の計算後に依存する内容が変更されました。",
  "results.recalculate": "再計算",
  "results.recalculating": "再計算中…",
  "results.saveFailed": "プロジェクトに保存できませんでした：{error}",
  "results.noRun":
    "{scenario} の完全シミュレーションはまだありません：実行されるまで、利用者数は式による推計です。",
  "results.openSimLab": "Sim Lab を開く",
  "results.fromRun": "利用者数は {when} の完全シミュレーションによるものです。",
  "results.fromOlderRun":
    "利用者数は Sim Lab で選んだ {when} の完全シミュレーションによるものです（最新ではありません）。",
  "results.changedSinceRun":
    "{when} の完全シミュレーション以降にプロジェクトが変更されました。表を更新するには Sim Lab で再実行してください。",
  "results.calculating": "計算中",
  "results.step.railway": "鉄道を構築中",
  "results.step.service": "平日ダイヤを計画中",
  "results.step.timetable": "時刻表を計画中：{day}",
  "results.step.timetables": "時刻表を計画中",
  "results.step.costs": "費用の数量を計算中",
  "results.step.benefits": "便益の所要時間を計算中",
  "results.timeLeft": "残り約 {time}",
  "results.sec": "{n} 秒",
  "results.min": "{n} 分",
  "results.waitingMapData": "OpenStreetMap の地図データを待っています",
  "results.done": "完了",
  "results.staleBar": "表、費用、時刻表、配線略図は古くなっています：計算後にプロジェクトが変更されました。",
  "results.notCalculated": "未計算：この鉄道からはまだ何も計算されていません。",
  "results.notCalculatedRun":
    "未計算：この鉄道からはまだ何も計算されていません。計算するには Sim Lab で実行してください。",
  "results.staleBarRun":
    "表、費用、時刻表、配線略図は古くなっています：計算後にプロジェクトが変更されました。更新するには Sim Lab で実行してください。",
} satisfies ResultsMessages;
