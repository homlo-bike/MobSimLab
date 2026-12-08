import type { otherProjectsEn } from "./en";

/** Tiếng Việt: messages of the other projects shown as read-only map layers. */
export const otherProjectsVi: Record<keyof typeof otherProjectsEn, string> = {
  "otherProjects.tag": "Dự án khác",
  "otherProjects.unnamed": "Dự án khác",
  "otherProjects.add": "Hiển thị một dự án khác…",
  "otherProjects.pick": "Dự án cần hiển thị",
  "otherProjects.choose": "Chọn một dự án",
  "otherProjects.none": "Không có dự án nào khác bạn có thể mở",
  "otherProjects.loading": "Đang tải các dự án của bạn…",
  "otherProjects.pickHint":
    "Mạng lưới của nó hiển thị dưới dạng lớp chỉ đọc cho mọi người trong dự án này. Đây là ảnh chụp: thay đổi ở đó sẽ hiện ở đây khi có người làm mới.",
  "otherProjects.addThis": "Hiển thị",
  "otherProjects.adding": "Đang chụp…",
  "otherProjects.close": "Đóng",
  "otherProjects.full": "Có thể hiển thị tối đa {n} dự án khác.",
  "otherProjects.snapshot": "Ảnh chụp ngày {date}:",
  "otherProjects.counts": "{lines} tuyến, {stops} điểm dừng, {stations} ga, {depots} bãi xe.",
  "otherProjects.readOnly":
    "Chỉ đọc. Nhấp vào tuyến, điểm dừng, ga, bãi xe hoặc đường ray để xem đó là gì. Điểm dừng và ga mới sẽ bám vào điểm dừng và ga của nó.",
  "otherProjects.show": "Hiển thị",
  "otherProjects.element.lines": "Tuyến",
  "otherProjects.element.stops": "Điểm dừng và ga",
  "otherProjects.element.depots": "Bãi xe",
  "otherProjects.element.tracks": "Đường ray",
  "otherProjects.refresh": "Làm mới ảnh chụp",
  "otherProjects.refreshing": "Đang làm mới…",
  "otherProjects.remove": "Gỡ bỏ",
  "otherProjects.failed": "Không thể chụp {name}: {error}",
  "otherProjects.tooLarge": "Các ảnh chụp quá lớn để lưu cùng dự án này. Hãy gỡ một dự án khác trước.",
  "otherProjects.kind.line": "Tuyến",
  "otherProjects.kind.stop": "Điểm dừng",
  "otherProjects.kind.station": "Ga",
  "otherProjects.kind.depot": "Bãi xe",
  "otherProjects.kind.track": "Đường ray",
  "otherProjects.click.lines": "Tuyến: {lines}",
  "otherProjects.click.note": "Dự án khác, chỉ đọc (ảnh chụp ngày {date})",
};
