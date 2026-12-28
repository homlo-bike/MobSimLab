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
  "dzone2.none": "Chưa có vùng: hãy chạy các tuyến trong Sim Lab.",
};
