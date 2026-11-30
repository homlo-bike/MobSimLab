import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (zh). */
export const resultsZh = {
  "results.saved": "已随项目保存。",
  "results.savedAt": "已随项目保存，计算于 {when}。",
  "results.stale": "已过时：计算后，其依赖的内容已更改。",
  "results.staleAt": "已过时：自 {when} 计算后，其依赖的内容已更改。",
  "results.recalculate": "重新计算",
  "results.recalculating": "正在重新计算…",
  "results.saveFailed": "无法随项目保存：{error}",
  "results.notCalculated": "尚未计算：尚未根据这条铁路计算任何结果。",
  "results.calculate": "计算",
  "results.calculating": "正在计算",
  "results.step.railway": "正在构建铁路",
  "results.step.service": "正在规划工作日运营",
  "results.step.timetable": "正在规划时刻表：{day}",
  "results.step.timetables": "正在规划时刻表",
  "results.step.costs": "正在计算成本所需的工程量",
  "results.step.benefits": "正在计算效益所需的出行时间",
  "results.timeLeft": "大约还需 {time}",
  "results.sec": "{n} 秒",
  "results.min": "{n} 分钟",
  "results.waitingMapData": "正在等待 OpenStreetMap 的地图数据",
  "results.done": "已完成",
  "results.staleBar": "表格、成本、时刻表和示意图已过期：计算之后项目已更改。",
} satisfies ResultsMessages;
