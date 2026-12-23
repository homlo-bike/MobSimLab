import type { SaveStatusMessages } from "./en";

/** Save symbol messages (zh). */
export const saveStatusZh = {
  "save.savedAt": "已于 {time} 保存",
  "save.notSaved": "未保存",
  "save.notSavedYet": "尚未保存",
  "save.noConnection": "无连接",
  "save.noServer": "无法连接到服务器。",
  "save.deviceOfflineShort": "设备离线",
  "save.deviceOffline": "此设备处于离线状态。",
  "save.reconnecting": "正在重新连接…",
  "save.connected": "已连接",
  "save.conflictShort": "保存冲突",
  "save.kept.one": "{count} 个图纸保存在此设备上，直到保存成功。",
  "save.kept.other": "{count} 个图纸保存在此设备上，直到保存成功。",
  "save.notKept.one": "{count} 个图纸无法保存在此设备上：请在保存成功前保持此页面打开。",
  "save.notKept.other": "{count} 个图纸无法保存在此设备上：请在保存成功前保持此页面打开。",
  "save.discarded": "已放弃的更改（使用对方的）",
  "save.bringBack": "恢复：{drawing}（{time}）",
  "save.details": "保存与连接",
  "save.connection": "连接",
  "save.changes": "更改",
} satisfies SaveStatusMessages;
