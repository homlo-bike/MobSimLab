import type { scenariosUiEn } from "./en";

/** vi messages of project scenarios; see ./en.ts. */
export const scenariosUiVi: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Mặc định",
  "scn2.title": "Kịch bản",
  "scn2.intro":
    "Mỗi đối tượng thuộc một hoặc nhiều kịch bản. Bản đồ hiện kịch bản được chọn trong Lớp bản đồ.",
  "scn2.nameOf": "Tên của {name}",
  "scn2.up": "Lên",
  "scn2.down": "Xuống",
  "scn2.archive": "Lưu trữ",
  "scn2.unarchive": "Khôi phục",
  "scn2.archived": "Đã lưu trữ",
  "scn2.deleteConfirm": "Xóa {name}? Các đối tượng chỉ có trong đó cũng bị xóa.",
  "scn2.deleteYes": "Xóa",
  "scn2.lastOne": "Kịch bản cuối cùng",
  "scn2.new": "Kịch bản mới",
  "scn2.copyFrom": "Sao chép đối tượng từ",
  "scn2.copyNone": "Không",
  "scn2.add": "Thêm kịch bản",
  "scn2.field": "Kịch bản",
  "scn2.mapLabel": "Kịch bản",
  "scn2.compareIntro": "Số liệu của từng kịch bản. Quản lý kịch bản trong tùy chọn dự án.",
  "scn2.shownTag": "Trên bản đồ",
  "scn2.vsShown": "{change} so với {name}",
  "scn2.runOf": "Lần chạy {when}",
  "scn2.runOlder": "Lần chạy {when} (không phải mới nhất)",
  "scn2.noRun": "Chưa chạy",
  "scn2.runStale": "Đã cũ",
  "scn2.run": "Chạy",
  "scn2.runName": "Chạy {name}",
  "scn2.runNote": "Chạy sẽ mở Sim Lab với kịch bản đó trên bản đồ.",
};
