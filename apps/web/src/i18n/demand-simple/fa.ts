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
  "dzone2.none": "هنوز ناحیه‌ای نیست: یک خط منتشر کنید.",
  "dem2.quickRun": "اجرای سریع",
  "dem2.quickDone": "اجرای سریع {when}.",
  "dem2.quickNote":
    "اجرای سریع روی {zones} منطقهٔ بزرگ‌تر، بدون منافع ارزیابی: راهنمایی تقریبی برای مسافران. برای مسافران پروژه از اجرای کامل استفاده کنید.",
  "dem2.quickTag": "، اجرای سریع",
};
