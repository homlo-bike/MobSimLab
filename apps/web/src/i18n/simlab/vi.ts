import { simlabEn } from "./en";

/** vi messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabVi: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "Mô phỏng toàn hệ thống, hoặc một khoảng thời gian, trên máy chủ. Bảng điều khiển hiển thị từng bước khi chạy.",
  "simlab.full": "Mô phỏng đầy đủ",
  "simlab.period": "Một khoảng thời gian",
  "simlab.check.capacity": "Tìm sức chứa tối đa",
  "simlab.check.ridership": "Ước tính lượng khách",
  "simlab.check.peaks": "Mô phỏng giờ cao điểm đường phố",
  "simlab.check.conflicts": "Đếm xung đột xe",
  "simlab.run": "Chạy mô phỏng",
  "simlab.noLines": "Hãy thêm tuyến trước",
  "simlab.journeyFirst": "Hãy chạy mô phỏng đầy đủ trước.",
  "simlab.step": "Bước {n}/{total}: {step}",
  "simlab.step.calendar": "Số liệu ngày",
  "simlab.step.movement": "Di chuyển, {day}",
  "simlab.step.capacity": "Sức chứa, {period}",
  "simlab.step.road": "Cao điểm đường phố, {peak}",
  "simlab.step.ridership": "Lượng hành khách",
  "simlab.ridership.full":
    "{trips} chuyến đi mỗi ngày, trong đó {transit} bằng giao thông công cộng ({zones} vùng).",
  "simlab.ridership.quick":
    "Ước tính nhanh: {trips} chuyến đi mỗi ngày, trong đó {transit} bằng giao thông công cộng ({zones} vùng, gộp lại để chạy nhanh hơn).",
  "simlab.ridership.note": "Chưa mô hình hóa lượng hành khách: {note}.",
  "simlab.done": "Mô phỏng đã xong.",
  "simlab.paused": "Mô phỏng đã tạm dừng.",
  "simlab.stopped": "Mô phỏng đã dừng.",
  "simlab.pause": "Tạm dừng",
  "simlab.resume": "Tiếp tục",
  "simlab.saved": "Mô phỏng đã lưu",
  "simlab.none": "Chưa có mô phỏng nào được lưu.",
  "simlab.status.paused": "Đã tạm dừng",
  "simlab.stopFirst": "Hãy dừng trước",
  "simlab.replay": "Phát lại",
  "simlab.day": "Ngày",
  "simlab.time": "Thời gian",
  "simlab.prefs.title": "Mô phỏng",
};
