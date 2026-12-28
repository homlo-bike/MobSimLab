import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (vi). */
export const resultsVi = {
  "results.saved": "Đã lưu cùng dự án.",
  "results.savedAt": "Đã lưu cùng dự án, tính lúc {when}.",
  "results.stale": "Đã lỗi thời: điều mà nó phụ thuộc đã thay đổi kể từ khi tính.",
  "results.staleAt": "Đã lỗi thời: điều mà nó phụ thuộc đã thay đổi kể từ khi tính lúc {when}.",
  "results.recalculate": "Tính lại",
  "results.recalculating": "Đang tính lại…",
  "results.saveFailed": "Không thể lưu cùng dự án: {error}",
  "results.noRun":
    "Chưa có mô phỏng đầy đủ cho {scenario}: lượng hành khách lấy từ ước tính theo công thức cho đến khi chạy một mô phỏng.",
  "results.openSimLab": "Mở Sim Lab",
  "results.fromRun": "Lượng hành khách từ mô phỏng đầy đủ lúc {when}.",
  "results.fromOlderRun":
    "Lượng khách từ mô phỏng đầy đủ lúc {when}, chọn trong Sim Lab (không phải mới nhất).",
  "results.changedSinceRun":
    "Dự án đã thay đổi kể từ mô phỏng đầy đủ lúc {when}: hãy chạy lại trong Sim Lab để cập nhật các bảng.",
  "results.calculating": "Đang tính",
  "results.step.railway": "Đang dựng đường sắt",
  "results.step.service": "Đang lập kế hoạch chạy tàu ngày thường",
  "results.step.timetable": "Đang lập biểu đồ chạy tàu: {day}",
  "results.step.timetables": "Đang lập các biểu đồ chạy tàu",
  "results.step.costs": "Đang tính khối lượng cho chi phí",
  "results.step.benefits": "Đang tính thời gian đi lại cho lợi ích",
  "results.timeLeft": "còn khoảng {time}",
  "results.sec": "{n} giây",
  "results.min": "{n} phút",
  "results.waitingMapData": "Đang chờ dữ liệu bản đồ từ OpenStreetMap",
  "results.done": "Xong",
  "results.staleBar": "Bảng, chi phí, lịch chạy tàu và sơ đồ đã cũ: dự án đã thay đổi kể từ khi tính.",
  "results.notCalculated": "Chưa tính: chưa có gì được tính từ tuyến đường sắt này.",
  "results.notCalculatedRun":
    "Chưa tính: chưa có gì được tính từ tuyến đường sắt này. Chạy trong Sim Lab để tính.",
  "results.staleBarRun":
    "Bảng, chi phí, lịch chạy tàu và sơ đồ đã cũ: dự án đã thay đổi kể từ khi tính. Chạy trong Sim Lab để cập nhật.",
} satisfies ResultsMessages;
