import type { FitMessages } from "./en";

/** Fit report messages (vi). */
export const fitVi = {
  "tnav.demand.fit": "Độ khớp mô hình",
  "fit.title": "Độ khớp mô hình",
  "fit.intro":
    "So sánh lượt lên xe ngày thường của mô phỏng đầy đủ với số quan sát. GEH dưới 5 là khớp tốt; số ngày thường được chia cho {hours} giờ, vì GEH dành cho lưu lượng theo giờ.",
  "fit.noRun": "Chạy một mô phỏng đầy đủ có Lượng khách trong Sim Lab để so sánh.",
  "fit.nothing": "Chưa có quan sát nào. Tải lên số đếm quan sát hoặc nhập lượt lên xe theo trạm bên dưới.",
  "fit.counts": "Số đếm quan sát",
  "fit.stations": "Lượt lên đã nhập",
  "fit.col.set": "Quan sát",
  "fit.col.compared": "Đã so sánh",
  "fit.col.geh": "GEH dưới 5",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} / {total}",
  "fit.col.item": "Tuyến hoặc trạm",
  "fit.col.observed": "Quan sát",
  "fit.col.modelled": "Mô hình",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "Tuyến",
  "fit.kind.stop": "Trạm",
  "fit.notInRun": "Không có trong lượt chạy",
  "fit.rows": "Từng số đếm ({n})",
  "fit.rowsTyped": "Từng trạm ({n})",
  "fit.shares": "Tỷ phần phương thức",
  "fit.col.mode": "Phương thức",
  "fit.mode.transit": "Giao thông công cộng",
  "fit.mode.car": "Ô tô",
  "fit.mode.walk": "Đi bộ",
  "fit.mode.cycle": "Xe đạp",
  "fit.carKm": "Chuyến ô tô trung bình",
  "fit.upload": "Tải số đếm CSV",
  "fit.uploadHelp":
    "Các cột kind (line hoặc stop), id (mã hoặc tên) và lượt lên ngày thường. Thay thế số đếm đã lưu trước đó, và các lượt chạy Sim Lab hiệu chỉnh theo chúng.",
  "fit.remove": "Xóa số đếm",
} satisfies FitMessages;
