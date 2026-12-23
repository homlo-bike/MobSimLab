import type { SaveStatusMessages } from "./en";

/** Save symbol messages (vi). */
export const saveStatusVi = {
  "save.savedAt": "Đã lưu lúc {time}",
  "save.notSaved": "Chưa lưu",
  "save.notSavedYet": "Chưa được lưu",
  "save.noConnection": "Không có kết nối",
  "save.noServer": "Không có kết nối tới máy chủ.",
  "save.deviceOfflineShort": "Thiết bị ngoại tuyến",
  "save.deviceOffline": "Thiết bị này đang ngoại tuyến.",
  "save.reconnecting": "Đang kết nối lại…",
  "save.connected": "Đã kết nối",
  "save.conflictShort": "Xung đột khi lưu",
  "save.kept.one": "{count} bản vẽ được giữ trên thiết bị này cho đến khi được lưu.",
  "save.kept.other": "{count} bản vẽ được giữ trên thiết bị này cho đến khi được lưu.",
  "save.notKept.one":
    "{count} bản vẽ không được giữ trên thiết bị này: hãy để trang này mở cho đến khi được lưu.",
  "save.notKept.other":
    "{count} bản vẽ không được giữ trên thiết bị này: hãy để trang này mở cho đến khi được lưu.",
  "save.discarded": "Thay đổi đã bỏ (Lấy bản của họ)",
  "save.bringBack": "Khôi phục: {drawing} ({time})",
  "save.details": "Lưu và kết nối",
  "save.connection": "Kết nối",
  "save.changes": "Thay đổi",
} satisfies SaveStatusMessages;
