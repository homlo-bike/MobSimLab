import type { demandSimpleEn } from "./en";

/** fa messages of the simplified demand model; see ./en.ts. */
export const demandSimpleFa: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "خلاصه",
  "dem2.riders": "مسافران",
  "dem2.people": "جمعیت",
  "dem2.jobs": "مشاغل",
  "dem2.trips": "سفر در روز کاری",
  "dem2.quick": "برآورد سریع",
  "dem2.fromRegions": "{count} ناحیه از اعداد مناطق شما استفاده می‌کند.",
  "dzone2.none": "هنوز منطقه‌ای نیست: خطوط را در Sim Lab اجرا کنید.",
};
