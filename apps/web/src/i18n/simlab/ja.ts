import { simlabEn } from "./en";

/** ja messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabJa: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "システム全体または 1 つの時間帯をサーバーで実行します。コンソールに各ステップが表示されます。",
  "simlab.full": "フルシミュレーション",
  "simlab.period": "1 つの時間帯",
  "simlab.check.capacity": "最大容量を求める",
  "simlab.check.ridership": "利用者数の推定",
  "simlab.check.peaks": "道路のピークをシミュレート",
  "simlab.check.conflicts": "車両の競合を数える",
  "simlab.run": "シミュレーションを実行",
  "simlab.noLines": "先に路線を追加してください",
  "simlab.journeyFirst": "先にフルシミュレーションを実行してください。",
  "simlab.step": "ステップ {n} / {total}: {step}",
  "simlab.step.calendar": "日の数値",
  "simlab.step.movement": "移動、{day}",
  "simlab.step.capacity": "容量、{period}",
  "simlab.step.road": "道路ピーク、{peak}",
  "simlab.step.ridership": "利用者数",
  "simlab.ridership.full": "1日 {trips} トリップ、うち公共交通 {transit}（{zones} ゾーン）。",
  "simlab.ridership.quick":
    "簡易推計：1日 {trips} トリップ、うち公共交通 {transit}（{zones} ゾーン、高速化のため集約）。",
  "simlab.ridership.note": "利用者数はモデル化されませんでした：{note}。",
  "simlab.done": "シミュレーションが完了しました。",
  "simlab.paused": "シミュレーションを一時停止しました。",
  "simlab.stopped": "シミュレーションを停止しました。",
  "simlab.pause": "一時停止",
  "simlab.resume": "再開",
  "simlab.saved": "保存済みシミュレーション",
  "simlab.none": "保存済みのシミュレーションはまだありません。",
  "simlab.status.paused": "一時停止中",
  "simlab.stopFirst": "先に停止してください",
  "simlab.replay": "リプレイ",
  "simlab.day": "日",
  "simlab.time": "時刻",
  "simlab.prefs.title": "シミュレーション",
};
