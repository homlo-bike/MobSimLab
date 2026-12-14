import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (vi). */
export const workspaceUiVi = {
  "checks.menu": "Kiểm tra",
  "checks.menuCount": "Kiểm tra: {errors} lỗi, {warnings} cảnh báo",
  "checks.title": "Kiểm tra của mọi phương thức",
  "checks.none":
    "Chưa có gì để kiểm tra. Hãy vẽ một tuyến, đường sắt hoặc depot, kết quả kiểm tra sẽ hiện ở đây.",
  "checks.filter.all": "All",
  "checks.filter.error": "Errors",
  "checks.filter.warning": "Warnings",
  "checks.noErrors": "No errors",
  "checks.noWarnings": "No warnings",
  "fix.setRadius": "Set radius {radius}",
  "fix.widenAll": "Widen all curves",
  "fix.showPoint": "Show point",
  "fix.showSteepest": "Show steepest part",
  "fix.makeElevated": "Make elevated",
  "fix.makeUnderground": "Make underground",
  "fix.advice.rampLength": "Lengthen the track, or move the level change further from its end.",
  "fix.advice.stationGround": "Make the station elevated or underground, or regrade the street.",
  "fix.setStorage": "Set to storage",
  "fix.deleteTrack": "Delete track",
  "fix.selectTrack": "Select track",
  "fix.removeExtraPoints": "Remove extra points",
  "fix.addChangeover": "Add changeover point",
  "fix.matchLevel": "Match joined level",
  "fix.deleteChangeover": "Delete changeover point",
  "fix.advice.joinStorage": "Join its station track to a running track.",
  "fix.advice.sameGauge": "Join a track of the same gauge.",
  "checks.lastOpened": "như lần mở gần nhất",
  "checks.ruleDetail": "Quy tắc: {rule} · {cite}",
  "checkRule.stop_spacing": "Khoảng cách giữa các điểm dừng",
  "checkRule.stop_near_junction": "Điểm dừng ngay trước giao lộ",
  "checks.customGroup": "Quy tắc riêng",
  "checks.customMin": "{rule}: {what} là {value}, nhỏ hơn mức tối thiểu {limit}.",
  "checks.customMax": "{rule}: {what} là {value}, lớn hơn mức tối đa {limit}.",
  "checkRule.brt_corridor": "Bố trí hành lang BRT",
  "checks.brtSide":
    "{line}: làn xe buýt chạy dọc mép đường, nơi xe rẽ, xe đỗ và giao hàng gây cản trở. BRT Standard chấm điểm cao nhất cho làn ở giữa đường.",
  "checks.brtNoPassing":
    "{line}: các nhà ga không có làn vượt, nên xe đang đỗ ở sân ga giữ chân xe phía sau và tuyến tốc hành không vượt được. BRT Standard khuyến nghị làn vượt tại nhà ga.",
  "checkRule.stop_length": "Chiều dài điểm dừng cho các vị trí đón khách",
  "checkRule.step_free_stops": "Lên xe không bậc tại điểm dừng",
  "checks.stopShort":
    "{line}: điểm dừng {stop} dài {length}, nhưng {areas} vị trí đón khách cho xe dài {vehicle} cần {need}. Xe buýt xếp hàng trên làn phía sau điểm dừng.",
  "checks.stopStepUp":
    "{line}: điểm dừng {stop}: vỉa cao {kerb}, sàn xe {floor}, bậc lên {step}, hơn {limit}. Hãy nâng vỉa để lên xe không bậc.",
  "checks.stopStepDown":
    "{line}: điểm dừng {stop}: vỉa cao {kerb}, cao hơn sàn xe {floor} là {step}, hơn {limit}. Hãy hạ vỉa, nếu không cửa không mở được phía trên.",
  "checkRule.platform_width": "Chiều rộng sân ga",
  "checkRule.platform_alignment": "Sân ga trên đường cong hoặc dốc",
  "checks.platformWidthSide":
    "{mode}: sân ga bên rộng {width}, hẹp hơn mức tối thiểu {min} ({stations}). Người chờ chen vào vùng nguy hiểm ở mép. Hãy nới rộng trong Quy tắc thiết kế.",
  "checks.platformWidthIsland":
    "{mode}: sân ga đảo rộng {width}, hẹp hơn mức tối thiểu {min} ({stations}). Người chờ chen vào vùng nguy hiểm ở hai mép. Hãy nới rộng trong Quy tắc thiết kế.",
  "checkRule.transfer_walk": "Quãng đi bộ chuyển tuyến",
  "checks.transferWalk":
    "{a} và {b} cắt nhau, nhưng hai điểm dừng gần nhất, {from} và {to}, cách nhau {distance}, xa hơn {limit}: người chuyển tuyến phải đi bộ xa. Hãy đặt điểm dừng của mỗi tuyến gần chỗ giao nhau.",
  "checks.spacingShort":
    "{line}: điểm dừng {from} và {to} cách nhau {distance}, gần hơn khoảng cách ngắn nhất {limit}.",
  "checks.spacingLong":
    "{line}: điểm dừng {from} và {to} cách nhau {distance}, xa hơn khoảng cách dài nhất {limit}.",
  "checkRule.curve_radius": "Bán kính đường cong",
  "checkRule.gradient": "Độ dốc tối đa",
  "checkRule.platform_length": "Chiều dài sân ga cho đoàn tàu dài nhất",
  "checkRule.track_clearance": "Khoảng cách giữa các đường ray",
  "checkRule.switch_placement": "Ghi đặt trên đường thẳng, bằng phẳng",
  "checkRule.signal_spacing": "Khoảng cách tín hiệu và quãng đường phanh",
  "checkRule.level_crossings": "Đường ngang",
  "checkRule.terminus_turnback": "Quay đầu ở cuối tuyến",
  "checkRule.stabling_length": "Chiều dài đường đỗ tàu",
  "checkRule.street_running": "Tàu điện trong dòng giao thông",
  "checkRule.cycling_and_rails": "Người đi xe đạp và ray tàu điện",
  "checkRule.dedicated_lanes": "Xe buýt trong dòng giao thông",
  "checkRule.line_directness": "Tuyến trực tiếp",
  "checkRule.swept_path": "Vệt quét tại chỗ rẽ và điểm dừng",
  "checks.streetLine": "Tuyến đường bộ · {name}",
  "checks.railway": "Đường sắt",
  "checks.depot": "Depot · {name}",
  "undo.undo": "Hoàn tác",
  "undo.redo": "Làm lại",
  "tour.checks.title": "Kiểm tra",
  "tour.checks.body":
    "Chiếc chuông liệt kê kiểm tra của mọi phương thức, lỗi trước: tuyến đường bộ, đường sắt, depot và tuyến của plugin. Chọn một mục để xem vị trí.",
  "settings.serverTab": "Máy chủ",
  "settings.server.local":
    "MobSimLab đang chạy trên máy tính này. Thay vào đó, bạn có thể kết nối ứng dụng với một máy chủ MobSimLab chạy nền, chẳng hạn máy chủ Docker.",
  "settings.server.address": "Địa chỉ máy chủ",
  "settings.server.connect": "Kết nối",
  "settings.server.note":
    "Ứng dụng kiểm tra máy chủ và hỏi trước khi chuyển. Các dự án trên máy tính này vẫn ở đây: hãy chuyển chúng bằng cách lưu thành tệp .mslab. Bạn có thể chuyển lại trong Cài đặt của ứng dụng (⌘, hoặc Ctrl+,).",
} satisfies WorkspaceUiMessages;
