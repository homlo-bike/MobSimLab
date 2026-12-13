import type { scenariosUiEn } from "./en";

/** vi messages of project scenarios; see ./en.ts. */
export const scenariosUiVi: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Mặc định",
  "scn2.title": "Kịch bản",
  "scn2.intro":
    "Mỗi kịch bản là một giai đoạn của dự án. Mỗi đối tượng thuộc một hoặc nhiều kịch bản được đánh dấu trong phần cài đặt của nó, nên không cần vẽ lại lần nào. Bản đồ, công cụ và bảng hiển thị kịch bản được chọn trong Lớp bản đồ, và đối tượng mới được đưa vào đó.",
  "scn2.nameOf": "Tên của {name}",
  "scn2.up": "Đưa {name} lên",
  "scn2.down": "Đưa {name} xuống",
  "scn2.archive": "Lưu trữ",
  "scn2.unarchive": "Khôi phục",
  "scn2.archived": "đã lưu trữ",
  "scn2.deleteConfirm": "Xóa {name}? Các đối tượng chỉ thuộc kịch bản này cũng bị xóa.",
  "scn2.deleteYes": "Xóa",
  "scn2.lastOne": "Dự án luôn giữ ít nhất một kịch bản.",
  "scn2.new": "Kịch bản mới",
  "scn2.copyFrom": "Bắt đầu với các đối tượng của",
  "scn2.copyNone": "Không có đối tượng",
  "scn2.add": "Thêm kịch bản",
  "scn2.field": "Kịch bản",
  "scn2.mapLabel": "Kịch bản",
  "scn2.compareIntro":
    "Số liệu của mỗi kịch bản, tính từ các đối tượng thuộc kịch bản đó. Tạo và quản lý kịch bản trong Tùy chọn dự án → Kịch bản.",
  "scn2.shownTag": "trên bản đồ",
  "scn2.vsShown": "{change} so với {name}",
};
