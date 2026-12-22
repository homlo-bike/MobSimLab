import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (fa). */
export const dataLimitsFa = {
  "dl.tab": "محدودیت‌های داده",
  "dl.intro":
    "اندازهٔ مجاز منطقهٔ پروژه، داده‌های نقشهٔ آن و فایل‌های بارگذاری‌شده؛ تغییر بی‌درنگ و بدون راه‌اندازی دوباره اعمال می‌شود. محدودیت‌هایی که از خود سرور محافظت می‌کنند، مانند حافظه و مهلت‌ها، در تنظیمات سرور می‌مانند.",
  "dl.osmMaxAreaKm2": "منطقهٔ ورود OSM",
  "dl.osmPbfMaxMb": "اندازهٔ فایل OSM",
  "dl.areaMaxMb": "دادهٔ منطقهٔ پروژه",
  "dl.demMaxAreaKm2": "منطقهٔ ورود ارتفاع",
  "dl.demUploadMaxMb": "اندازهٔ فایل ارتفاع",
  "dl.populationMaxAreaKm2": "منطقهٔ ورود جمعیت",
  "dl.populationUploadMb": "اندازهٔ فایل جمعیت",
  "dl.mslabMaxMb": "اندازهٔ فایل پروژه",
  "dl.unitKm2": "کیلومتر مربع",
  "dl.unitMb": "مگابایت",
  "dl.inForceOwn": "در حال اجرا: {value} {unit}، تنظیم‌شده در اینجا.",
  "dl.inForceDefault": "در حال اجرا: {value} {unit}، پیش‌فرض سرور.",
  "dl.serverDefault": "پیش‌فرض سرور: {value} ‏({env}).",
  "dl.range": "مجاز: از {min} تا {max}.",
  "dl.emptyHint":
    "برای استفاده از پیش‌فرض سرور، فیلد را خالی بگذارید. یک کشور کامل با جزئیات کامل ده‌ها گیگابایت لازم دارد: راهروها را با «فقط جاده‌های اصلی و راه‌آهن» بکشید.",
} satisfies DataLimitsMessages;
