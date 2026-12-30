import type { RailGuardMessages } from "./en";

/** Rail guard messages (vi). */
export const railGuardVi = {
  "railGuard.title": "Lưu đường sắt của tác tử",
  "railGuard.help":
    "Các quy tắc mà mọi tác tử lưu đường sắt trực tiếp phải tuân theo. Lần lưu của một người không bao giờ bị chặn, các tác tử đề xuất thay đổi để xem xét cũng vậy.",
  "railGuard.tracks": "Đường ray được bảo vệ",
  "railGuard.tracksHelp":
    "Mã đường ray mà tác tử không được thay đổi hay xóa, cũng không được thêm, đổi hay xóa ghi trên đó. Phân tách bằng dấu phẩy; để trống: không có.",
  "railGuard.move": "Dịch chuyển ghi tối đa trong một lần lưu, m",
  "railGuard.moveHelp": "Để trống: không giới hạn.",
  "railGuard.cooldown": "Tạm dừng sau khi một người lưu đường sắt, phút",
  "railGuard.cooldownHelp":
    "Trong khoảng thời gian này sau khi một người lưu, tác tử không được lưu đường sắt. Để trống: không tạm dừng.",
  "railGuard.saved": "Đã lưu quy tắc.",
  "railGuard.owners": "Chỉ Chủ sở hữu dự án thay đổi các quy tắc này.",
  "railGuard.badTracks": "Mã đường ray là số nguyên, phân tách bằng dấu phẩy.",
} satisfies RailGuardMessages;
