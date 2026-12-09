import type { AgentSessionsMessages } from "./en";

/** Agent session messages (zh). */
export const agentSessionsZh = {
  "session.project": "该智能体工作的项目",
  "session.choose": "勾选一个或多个项目",
  "session.account": "无项目：账户会话",
  "session.help":
    "智能体只在你勾选的项目中工作，无法访问其他项目。账户会话不读取任何项目：它只能列出、创建、复制和打开项目文件。",
  "session.inProject": "项目：{projects}",
  "session.accountBadge": "账户会话：只能列出、创建、复制和打开项目",
} satisfies AgentSessionsMessages;
