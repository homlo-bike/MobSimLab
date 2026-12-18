import type { VersionHistoryMessages } from "./en";

/** Version history messages (zh). */
export const versionHistoryZh = {
  "history.title": "版本历史",
  "history.kept":
    "每次保存都会保留：最近 24 小时的全部保留，之后一周内每小时保留一个，再之后 90 天内每天保留一个。",
  "history.part": "部分",
  "history.version": "版本 {n}",
  "history.current": "当前",
  "history.agent": "{name}（智能体）",
  "history.stations": "车站：{n}",
  "history.tracks": "轨道：{n}",
  "history.km": "轨道公里：{n}",
  "history.lines": "线路：{n}",
  "history.restoredFrom": "从版本 {n} 恢复",
  "history.preview": "在地图上查看",
  "history.restore": "恢复",
  "history.restored": "版本 {n} 已恢复为版本 {m}。",
  "history.clash": "有人刚刚保存了这一部分。请重试。",
  "history.unsaved": "您最近的更改仍在保存中。请稍后重试。",
  "history.empty": "暂无保留的版本。",
  "history.more": "显示更早的版本",
  "history.previewing": "{when} 的版本 {n} 以紫色显示在地图上。项目不会改变。",
  "history.back": "返回历史",
  "history.closePreview": "关闭预览",
  "history.bigRemoval":
    "此更改删除了铁路 {total} 个车站、轨道和道岔中的 {removed} 个。在您选择之前不会保存。",
  "history.saveAnyway": "仍然保存",
  "history.deleteOlder": "删除旧版本",
  "history.deleteOlderAsk": "删除当前版本以外的所有版本？此操作无法撤销。",
  "history.deletedOlder": "已删除 {n} 个旧版本。",
} satisfies VersionHistoryMessages;
