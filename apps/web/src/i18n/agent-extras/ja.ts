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
  "agentx.access.propose": "変更を提案",
  "agentx.proposeHelp":
    "変更を提案：エージェントがプロジェクトの保存済みの部分に加える変更は、提案として保留され、あなたが承認または却下します。その他の変更は拒否されます。",
  "agentx.changes": "変更",
  "agentx.noChanges": "このエージェントは過去30日間に何も変更していません。",
  "agentx.session": "{project}、{from}〜{to}",
  "agentx.sessionParts": "変更：{parts}",
  "agentx.undo": "元に戻す",
  "agentx.undone": "元に戻しました",
  "agentx.undoConflict":
    "エージェントの後に誰かが{parts}を保存しました。「それでも元に戻す」は、その後の変更も置き換えます。",
  "agentx.undoAnyway": "それでも元に戻す",
  "agentx.undoDone": "元に戻しました：{parts}。",
  "agentx.proposals": "エージェントからの提案",
  "agentx.proposal": "{client} が {project} の変更を提案しています",
  "agentx.more": "表示されていない変更：{count} 件",
  "agentx.partConflict": "エージェントが基にした後、誰かがこれを保存しました。",
  "agentx.accept": "承認",
  "agentx.reject": "却下",
  "agentx.acceptConflict":
    "エージェントの開始後に誰かが{parts}を保存しました。「それでも承認」はその変更を置き換えます。",
  "agentx.acceptAnyway": "それでも承認",
  "agentx.acceptDone": "保存しました：{parts}。",
  "agentx.rejected": "却下しました。何も保存されていません。",
  "agentx.op.added": "追加",
  "agentx.op.removed": "削除",
  "agentx.teams": "エージェントチャットのチーム",
  "agentx.teamsHelp":
    "このエージェントのチーム名（カンマ区切り、例: tram、depots）。エージェントチャットで @tram と書くと、そのチームのすべてのエージェントにメンションします。",
} satisfies AgentExtrasMessages;
