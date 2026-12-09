import type { AgentSessionsMessages } from "./en";

/** Agent session messages (ja). */
export const agentSessionsJa = {
  "session.project": "プロジェクト",
  "session.choose": "プロジェクトを選択",
  "session.account": "プロジェクトなし：アカウントセッション",
  "session.help":
    "エージェントはこの1つのプロジェクトだけで作業し、ほかのプロジェクトには届きません。アカウントセッションはどのプロジェクトも読み取りません。プロジェクトファイルの一覧表示、作成、コピー、オープンだけができます。別のプロジェクトで作業するには、そこで新しいセッションを接続してください。",
  "session.inProject": "プロジェクト：{project}",
  "session.accountBadge": "アカウントセッション：プロジェクトの一覧、作成、コピー、オープンのみ",
} satisfies AgentSessionsMessages;
