import type { LiveMessages } from "./en";

/** Presence and live change messages (ja). */
export const liveJa = {
  "live.title": "このプロジェクトにいる他の人",
  "live.people": "このプロジェクトにいる他の人：{count}",
  "live.selected": "選択中: {object}",
  "live.agentFor": "{client}（{name} のエージェント）",
  "live.agentTool": "最後のツール: {tool}",
  "live.goTo": "{name} が作業している場所へ移動",
  "live.otherData": "プロジェクトのデータ",
  "live.changed": "{who} が新しい版を保存しました（{drawing}）。現在その版を表示しています。",
} satisfies LiveMessages;
