import type { demandSimpleEn } from "./en";

/** vi messages of the simplified demand model; see ./en.ts. */
export const demandSimpleVi: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "Tóm tắt",
  "dem2.riders": "Hành khách",
  "dem2.people": "Dân số",
  "dem2.jobs": "Việc làm",
  "dem2.trips": "Chuyến đi ngày thường",
  "dem2.quick": "Ước tính nhanh",
  "dem2.fromRegions": "{count} vùng dùng số liệu khu vực của bạn.",
  "dzone2.none": "Chưa có vùng: hãy công bố một tuyến.",
  "dem2.quickRun": "Chạy nhanh",
  "dem2.quickDone": "Lần chạy nhanh lúc {when}.",
  "dem2.quickNote":
    "Lần chạy nhanh trên {zones} vùng lớn hơn, không có lợi ích cho thẩm định: ước lượng sơ bộ số hành khách. Hãy dùng lần chạy đầy đủ cho lượng hành khách của dự án.",
  "dem2.quickTag": ", chạy nhanh",
};
