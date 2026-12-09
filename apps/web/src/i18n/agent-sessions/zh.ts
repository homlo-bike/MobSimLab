import type { AgentSessionsMessages } from "./en";

/** Agent session messages (zh). */
export const agentSessionsZh = {
  "session.project": "项目",
  "session.choose": "选择项目",
  "session.account": "无项目：账户会话",
  "session.help":
    "智能体只在这一个项目中工作，无法访问你的其他项目。账户会话不读取任何项目：它只能列出、创建、复制和打开项目文件。要在其他项目中工作，请在那里连接新的会话。",
  "session.inProject": "项目：{project}",
  "session.accountBadge": "账户会话：只能列出、创建、复制和打开项目",
} satisfies AgentSessionsMessages;
