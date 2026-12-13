import type { prefsPagesEn } from "./en";

/** vi messages of Project preferences pages; see ./en.ts. */
export const prefsPagesVi: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "Nhập và xuất",
  "prefs.spareTitle": "Phương tiện dự phòng",
  "prefs.spareIntro":
    "Phương tiện giữ dự phòng ngoài số đang chạy giờ cao điểm, tính theo tỷ lệ của số đó, cho từng phương thức. Đội xe trong Bảng → Biểu đồ chạy xe tính cả chúng.",
  "tt.tbl.blocksText":
    "Mỗi khối là một ngày của một phương tiện (một đoàn tàu với đường sắt): rời depot, các chuyến nối tiếp nhau với thời gian chờ ở mỗi đầu, và về depot. Đội xe gồm một phương tiện mỗi khối cộng với phương tiện dự phòng đặt trong tùy chọn dự án.",
  "ben.variablesShow": "Hiện các biến",
  "ben.variablesTitle": "Các biến của công thức",
};
