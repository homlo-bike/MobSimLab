import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (zh). */
export const agentExtrasZh = {
  "agentx.settings": "设置",
  "agentx.projects": "项目",
  "agentx.accessHelp":
    "此代理在您的项目中可以做什么。它获得的权限永远不会超过您自己的角色。只读：可以读取，但不做任何更改，也不启动运行。隐藏：看不到该项目。代理自己创建的项目对它保持开放。",
  "agentx.default": "其他项目",
  "agentx.access.write": "使用和更改",
  "agentx.access.read": "只读",
  "agentx.access.none": "隐藏",
  "agentx.addProject": "选择项目",
  "agentx.add": "添加",
  "agentx.remove": "移除",
  "agentx.limits": "每日限额",
  "agentx.runsPerDay": "每天运行次数",
  "agentx.computePerDay": "每天工作进程分钟数",
  "agentx.noLimit": "不限",
  "agentx.used": "过去 24 小时：运行 {runs} 次，工作进程 {minutes} 分钟。",
  "agentx.save": "保存",
  "agentx.saved": "已保存。",
} satisfies AgentExtrasMessages;
