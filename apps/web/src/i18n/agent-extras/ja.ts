import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (ja). */
export const agentExtrasJa = {
  "agentx.settings": "設定",
  "agentx.projects": "プロジェクト",
  "agentx.accessHelp":
    "このエージェントがあなたのプロジェクトでできること。あなた自身のロールを超える権限は得ません。読み取りのみ：読みますが、何も変更せず、実行も開始しません。非表示：プロジェクトが見えません。エージェントが自分で作ったプロジェクトは引き続き使えます。",
  "agentx.default": "その他のプロジェクト",
  "agentx.access.write": "使用と変更",
  "agentx.access.read": "読み取りのみ",
  "agentx.access.none": "非表示",
  "agentx.addProject": "プロジェクトを選択",
  "agentx.add": "追加",
  "agentx.remove": "削除",
  "agentx.limits": "1日の上限",
  "agentx.runsPerDay": "1日の実行数",
  "agentx.computePerDay": "1日のワーカー分数",
  "agentx.noLimit": "上限なし",
  "agentx.used": "直近24時間：実行 {runs} 件、ワーカー {minutes} 分。",
  "agentx.save": "保存",
  "agentx.saved": "保存しました。",
} satisfies AgentExtrasMessages;
