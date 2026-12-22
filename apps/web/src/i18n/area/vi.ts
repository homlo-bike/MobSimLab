import type { AreaMessages } from "./en";

/** Project area messages (vi). */
export const areaVi = {
  "aw.title": "Khu vực dự án",
  "aw.editing": "Đang sửa khu vực của {name}",
  "aw.search": "Tìm một địa điểm, như Homs, để đến đó và liệt kê các vùng OSM của nó",
  "aw.tools": "Công cụ vẽ",
  "aw.draw": "Vẽ đa giác",
  "aw.osm": "Khu vực OSM",
  "aw.hint.draw":
    "Chạm để thêm đỉnh. Chạm vào đỉnh đầu tiên hoặc nhấn Enter để khép đa giác. “Xoá đỉnh cuối” hoặc Backspace xoá đỉnh cuối.",
  "aw.hint.edit":
    "Chạm vào một đa giác để chọn. Kéo một đỉnh để di chuyển, kéo một trung điểm để thêm đỉnh, chạm vào một đỉnh rồi chọn “Xoá đỉnh” để xoá.",
  "aw.removeCorner": "Xoá đỉnh",
  "aw.removeLast": "Xoá đỉnh cuối",
  "aw.statArea": "Diện tích",
  "aw.statDownload": "Dung lượng tải ước tính",
  "aw.mb": "{mb} MB",
  "aw.limit": "Giới hạn {mb} MB",
  "aw.overLimit":
    "Khu vực chứa nhiều dữ liệu bản đồ hơn {mb} MB một dự án được phép. Hãy thu nhỏ, hoặc đặt các đa giác dọc tuyến thành chỉ đường chính và đường sắt.",
  "aw.polygons": "Đa giác",
  "aw.empty":
    "Chưa có đa giác. Vẽ một đa giác quanh mỗi nơi dự án bao gồm, và một đa giác hẹp dọc mỗi tuyến liên tỉnh.",
  "aw.detail.full": "Đầy đủ",
  "aw.detail.main": "Chỉ đường chính và đường sắt",
  "aw.polyLine": "{detail} · {area} km²",
  "aw.name": "Tên",
  "aw.detail": "Mức chi tiết",
  "aw.fullHelp": "Đường phố, lối đi, công trình, trường học và bệnh viện, dân số theo ô 100 m, địa hình.",
  "aw.mainHelp":
    "Đường cao tốc, quốc lộ và đường chính, đường sắt, địa hình, dân số theo ô 1 km. Không có công trình: vẽ các thị trấn dọc tuyến ở mức Đầy đủ cho bản đồ tiếng ồn và tiếp cận đi bộ.",
  "aw.delete": "Xoá đa giác",
  "aw.newName": "Khu vực {n}",
  "aw.save": "Lưu khu vực",
  "aw.confirm.title": "Tải dữ liệu bản đồ cho các phần mới?",
  "aw.confirm.body":
    "Mới hoặc đã đổi: {list}. Cần khoảng {mb} MB. Các phần đã xoá không còn được dùng. Không tải gì cho đến khi bạn xác nhận.",
  "aw.confirm.item": "{name} ({detail}, {area} km²)",
  "aw.confirm.back": "Quay lại bản đồ",
  "aw.confirm.save": "Lưu và tải {mb} MB",
  "aw.confirm.toGeofabrik":
    "Một đa giác hiện lớn hơn {max} km², nên dữ liệu bản đồ lấy từ Geofabrik thay vì Overpass: bản tải về của từng quốc gia mà các đa giác chạm tới, được cắt theo chúng.",
  "aw.select": "Chọn khu vực",
  "aw.selectHint": "Vẽ ranh giới dự án trên bản đồ. Dữ liệu bản đồ chỉ được tải bên trong đó.",
  "aw.change": "Đổi khu vực",
  "aw.download": "khoảng {mb} MB dữ liệu bản đồ",
  "aw.downloadNow": "Tải dữ liệu bản đồ ngay",
  "aw.downloadNowHelp": "Khi đó các công cụ đọc đường phố, đường sắt và tòa nhà từ bản sao riêng của dự án.",
  "aw.liveOnlyHelp":
    "Thay vào đó các công cụ đọc OpenStreetMap trực tiếp: chậm hơn và có thể lỗi khi dịch vụ bận. Bạn có thể tải xuống sau trong Dữ liệu bản đồ.",
  "aw.liveOnly": "dữ liệu bản đồ đọc trực tiếp",
  "aw.outline": "Đường viền khu vực dự án",
  "aw.prefsIntro":
    "Các đa giác vẽ quanh dự án. Dữ liệu bản đồ chỉ được tải bên trong chúng, theo mức chi tiết của từng đa giác.",
  "aw.dataFrom": "Dữ liệu bản đồ ngày {date}",
  "aw.noData": "Chưa tải dữ liệu bản đồ",
  "aw.editArea": "Sửa khu vực",
  "aw.drawArea": "Vẽ khu vực",
  "aw.refresh": "Làm mới dữ liệu bản đồ",
  "aw.refreshHelp":
    "Làm mới sẽ tải dữ liệu OpenStreetMap hiện tại cho cùng khu vực; đến lúc đó kế hoạch giữ nguyên ngày dữ liệu.",
  "aw.none": "Chưa có khu vực dự án. Hãy vẽ một khu vực để các công cụ có dữ liệu bản đồ.",
  "aw.saved": "Đã lưu khu vực.",
  "aw.data.noArea": "Hãy vẽ khu vực dự án trước trong Tuỳ chọn dự án: các lần nhập bao phủ khu vực đó.",
  "aw.data.area": "Khu vực dự án: {names}. Dữ liệu nhập chỉ bao phủ các đa giác này, {area} km².",
  "aw.pop.none": "Chưa có khu vực dự án. Hãy vẽ trong Tuỳ chọn dự án.",
  "aw.pop.box": "Các đa giác của khu vực dự án: {km2} km². Dữ liệu nhập chỉ bao phủ chúng.",
  "aw.tiles.other": "{count} ô bản đồ",
  "aw.count.other": "{count} đa giác",
  "aw.out.title": "Tải dữ liệu bản đồ bên ngoài khu vực dự án?",
  "aw.out.note": "Vùng {name} vượt ra ngoài khu vực dự án. Phần bên ngoài cần dữ liệu bản đồ mới.",
  "aw.out.part": "Phần bên ngoài",
  "aw.out.km2": "khoảng {km2} km²",
  "aw.out.detail": "Mức chi tiết cho phần bên ngoài",
  "aw.out.overLimit":
    "Khi thêm vùng này, khu vực dự án chứa nhiều dữ liệu bản đồ hơn mức {mb} MB cho phép của một dự án. Hãy chọn chỉ đường chính và đường sắt, hoặc thu nhỏ khu vực trong Tùy chọn dự án.",
  "aw.out.adds":
    "Tải xuống sẽ thêm vùng này vào khu vực dự án thành một đa giác mới, bạn có thể sửa sau trong cửa sổ khu vực.",
  "aw.out.keep": "Giữ vùng, không tải xuống",
  "aw.out.download": "Tải xuống {mb} MB",
  "aw.out.downloading": "Đang tải xuống…",
  "aw.data.regions": "Vùng Geofabrik",
  "aw.data.regionsHelp":
    "Một lần tải cho mỗi quốc gia mà các đa giác chạm tới, mỗi lần được cắt theo các đa giác.",
  "aw.outside.streetLine": "Tuyến {name} vượt ra ngoài khu vực dự án, nơi không có dữ liệu bản đồ.",
  "aw.outside.pluginLine": "Tuyến {name} vượt ra ngoài khu vực dự án, nơi không có dữ liệu bản đồ.",
  "aw.outside.railway": "Đường sắt vượt ra ngoài khu vực dự án, nơi không có dữ liệu bản đồ.",
  "aw.outside.depot": "Depot {name} vượt ra ngoài khu vực dự án, nơi không có dữ liệu bản đồ.",
  "aw.outside.cargoBike": "Tuyến xe đạp chở hàng vượt ra ngoài khu vực dự án, nơi không có dữ liệu bản đồ.",
  "aw.outside.fix": "Mở rộng khu vực trong Tùy chọn dự án, Khu vực dự án.",
} satisfies AreaMessages;
