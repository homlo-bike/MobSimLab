import type { VersionHistoryMessages } from "./en";

/** Version history messages (vi). */
export const versionHistoryVi = {
  "history.title": "Lịch sử phiên bản",
  "history.kept":
    "Mỗi lần lưu đều được giữ: tất cả trong 24 giờ qua, sau đó mỗi giờ một bản trong một tuần, rồi mỗi ngày một bản trong 90 ngày.",
  "history.part": "Phần",
  "history.version": "Phiên bản {n}",
  "history.current": "Hiện tại",
  "history.agent": "{name} (tác tử)",
  "history.stations": "Ga: {n}",
  "history.tracks": "Đường ray: {n}",
  "history.km": "Km đường ray: {n}",
  "history.lines": "Tuyến: {n}",
  "history.restoredFrom": "Khôi phục từ phiên bản {n}",
  "history.preview": "Xem trên bản đồ",
  "history.restore": "Khôi phục",
  "history.restored": "Phiên bản {n} đã được khôi phục thành phiên bản {m}.",
  "history.clash": "Ai đó vừa lưu phần này. Hãy thử lại.",
  "history.unsaved": "Các thay đổi mới nhất của bạn vẫn đang được lưu. Hãy thử lại sau giây lát.",
  "history.empty": "Chưa có phiên bản nào được giữ.",
  "history.more": "Hiện các phiên bản cũ hơn",
  "history.previewing": "Phiên bản {n} lúc {when} đang hiện màu tím trên bản đồ. Dự án không thay đổi.",
  "history.back": "Quay lại lịch sử",
  "history.closePreview": "Đóng xem trước",
  "history.bigRemoval":
    "Thay đổi này xóa {removed} trong số {total} ga, đường ray và ghi của đường sắt. Nó chưa được lưu cho đến khi bạn chọn.",
  "history.saveAnyway": "Vẫn lưu",
  "history.deleteOlder": "Xóa phiên bản cũ",
  "history.deleteOlderAsk": "Xóa mọi phiên bản trừ phiên bản hiện tại? Không thể hoàn tác.",
  "history.deletedOlder": "Đã xóa {n} phiên bản cũ.",
} satisfies VersionHistoryMessages;
