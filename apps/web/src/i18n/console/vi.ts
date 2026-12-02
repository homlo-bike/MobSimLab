import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (vi). */
export const consoleVi = {
  "console.tag.log": "Nhật ký",
  "console.tag.serverLog": "Máy chủ",
  "console.tag.webLog": "Ứng dụng web",
  "console.resize": "Kéo để đổi chiều cao bảng điều khiển",
  "settings.consoleLogs": "Hiện nhật ký trong bảng điều khiển",
  "settings.consoleLogs.about": "Các dòng nhật ký của máy chủ và ứng dụng web này, để dò lỗi",
  "settings.webLogLevel": "Mức nhật ký của ứng dụng web",
  "settings.serverLogLevel.adminOnly":
    "Máy chủ ghi các dòng từ mức nhật ký của nó trở lên. Chỉ quản trị viên mới đổi được.",
  "console.source.calculations": "Tính toán",
  "console.run.capacity": "Kiểm tra năng lực",
  "console.run.sweep": "Loạt thiết lập",
  "console.run.road": "Mô phỏng đường bộ",
  "console.run.calendar": "Chạy theo lịch",
  "console.run.demand": "Mô hình nhu cầu",
  "console.run.queued": "{job} đang chờ máy chủ.",
  "console.run.running": "{job} đã bắt đầu trên máy chủ.",
  "console.run.progress": "{job}: xong {percent}%.",
  "console.run.ready": "{job} đã sẵn sàng.",
  "console.run.cancelled": "{job} đã bị hủy.",
  "console.run.deleted": "{job} đã bị xóa.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
