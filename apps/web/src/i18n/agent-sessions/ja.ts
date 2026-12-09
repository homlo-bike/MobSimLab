import type { AgentSessionsMessages } from "./en";

/** Agent session messages (ja). */
export const agentSessionsJa = {
  "session.project": "このエージェントが作業するプロジェクト",
  "session.choose": "1つ以上のプロジェクトを選択",
  "session.account": "プロジェクトなし：アカウントセッション",
  "session.help":
    "エージェントは選択したプロジェクトだけで作業し、ほかには届きません。アカウントセッションはどのプロジェクトも読み取りません。プロジェクトファイルの一覧表示、作成、コピー、オープンだけができます。",
  "session.inProject": "プロジェクト：{projects}",
  "session.accountBadge": "アカウントセッション：プロジェクトの一覧、作成、コピー、オープンのみ",
} satisfies AgentSessionsMessages;
