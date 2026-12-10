import type { AgentChatMessages } from "./en";

/** Agent chat messages (ja). */
export const agentChatJa = {
  "agentChat.tab": "エージェント",
  "agentChat.empty":
    "まだメッセージはありません。このプロジェクトであなたのために作業するエージェントがここに書き、あなたの書いたことを読みます。",
  "agentChat.placeholder": "このプロジェクトのエージェントに書く",
  "agentChat.send": "送信",
  "agentChat.you": "あなた",
  "agentChat.private": "このチャットを見られるのは、あなたとこのプロジェクトのあなたのエージェントだけです。",
  "agentChat.newCount": "エージェント：新着 {count} 件",
  "agentChat.all": "すべて",
  "agentChat.formerAgent": "以前のエージェント",
  "agentChat.emptyPrivate": "まだメッセージはありません。ここに書いた内容は {name} だけが読みます。",
  "agentChat.placeholderTo": "{name} だけに書く",
  "agentChat.privateTo": "このタブはあなたと {name} だけが見られます。",
  "agentChat.tabShared": "チャット",
  "agentChat.newCountShared": "チャット：新着 {count} 件",
  "agentChat.placeholderShared": "プロジェクトの全員に書く。@ でメンション",
  "agentChat.emptyShared":
    "まだメッセージはありません。プロジェクトの全メンバーとそのエージェントがここで読み書きします。",
  "agentChat.sharedNote":
    "プロジェクトの全メンバーとそのエージェントが、過去のメッセージを含めこのタブを見られます。",
  "agentChat.readOnly": "このプロジェクトでのあなたの役割では、このタブを読めますが書き込めません。",
  "agentChat.agentOf": "{agent} · {person} のエージェント",
  "agentChat.filter": "表示",
  "agentChat.filter.all": "すべて",
  "agentChat.filter.people": "人",
  "agentChat.filter.agents": "エージェント",
  "agentChat.filter.toMe": "自分へのメンション",
  "agentChat.filter.mine": "自分と自分のエージェント",
  "agentChat.search": "チャットを検索",
  "agentChat.noMatch": "一致するメッセージはありません。",
  "agentChat.mentionList": "メンションできる人とエージェント",
  "agentChat.sharedTitle": "プロジェクトチャット",
  "agentChat.sharedHelp":
    "エージェントチャットの「すべて」タブは通常、各自と自分のエージェントとのチャットです。公開すると、全メンバーとそのエージェントの共通チャットになり、@ で互いにメンションできます。個人とそのエージェントの非公開タブは非公開のままです。",
  "agentChat.sharedLabel": "「すべて」タブを全メンバーとそのエージェントに公開する",
  "agentChat.sharedOwners": "変更できるのはプロジェクトの Owner だけです。",
  "agentChat.newMemberNote":
    "このプロジェクトのチャットは全メンバーに公開されています。ここで追加した人も過去のメッセージを読めます。",
  "agentChat.newAgentNote":
    "選択した各プロジェクトで、エージェントはエージェントチャットの「すべて」タブを過去のメッセージを含めて読み、Owner が公開している場合は全員のメッセージも読みます。他のエージェントの非公開タブは決して読みません。",
  "agentChat.loadOlder": "以前のメッセージを読み込む",
  "agentChat.deleted": "メッセージは削除されました",
  "agentChat.editLabel": "メッセージを編集",
  "agentChat.saveEdit": "保存",
  "agentChat.cancelEdit": "キャンセル",
  "agentChat.edited": "（編集済み）",
  "agentChat.edit": "編集",
  "agentChat.deleteConfirm": "このメッセージを削除しますか？本文は全員から消えます。",
  "agentChat.delete": "削除",
  "agentChat.mentionCount": "あなたへのメンション {count} 件",
  "agentChat.group.all": "全員",
  "agentChat.group.users": "すべての人",
  "agentChat.group.agents": "すべてのエージェント",
  "agentChat.group.team": "エージェントのチーム",
} satisfies AgentChatMessages;
