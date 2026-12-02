import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (zh). */
export const consoleZh = {
  "console.tag.log": "日志",
  "console.tag.serverLog": "服务器",
  "console.tag.webLog": "网页应用",
  "console.resize": "拖动以更改控制台高度",
  "settings.consoleLogs": "在控制台中显示日志",
  "settings.consoleLogs.about": "服务器和此网页应用的日志行，用于排查问题",
  "settings.webLogLevel": "网页应用日志级别",
  "settings.serverLogLevel.adminOnly": "服务器从其日志级别起写入日志行。只有管理员可以更改。",
  "console.source.calculations": "计算",
  "console.run.capacity": "通行能力测试",
  "console.run.sweep": "设置扫描",
  "console.run.road": "道路仿真",
  "console.run.calendar": "日历运行",
  "console.run.demand": "需求模型",
  "console.run.queued": "{job}正在等待服务器。",
  "console.run.running": "{job}已在服务器上开始。",
  "console.run.progress": "{job}：已完成 {percent}%。",
  "console.run.ready": "{job}已就绪。",
  "console.run.cancelled": "{job}已取消。",
  "console.run.deleted": "{job}已删除。",
  "console.calc.step": "{job}：{step}…",
} satisfies ConsoleMessages;
