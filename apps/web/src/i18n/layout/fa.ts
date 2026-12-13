import type { layoutEn } from "./en";

/** fa messages of the reworked project layout; see ./en.ts. */
export const layoutFa: Record<keyof typeof layoutEn, string> = {
  "layout.story": "حالت داستان",
  "layout.storyExit": "خروج از حالت داستان",
  "layout.street.create": "ساخت خط",
  "layout.street.close": "بستن خط",
  "layout.rail.split": "تقسیم ریل",
  "layout.rail.join": "پیوستن ریل‌ها",
  "layout.rail.selectFirst": "Select a track first",
  "layout.rail.hint.split": "روی ریل انتخاب‌شده در جایی که باید دو تکه شود کلیک کنید.",
  "layout.rail.joined": "ریل‌ها در ریل {a} به هم پیوستند.",
  "layout.rail.changeoverOnEnd": "تغییر سیستم روی انتهای ریل قرار می‌گیرد: روی انتهای یک ریل کلیک کنید.",
  "layout.setup.latchHint":
    "برای انتخاب خیابان‌ها یا تقاطع‌ها روی آن‌ها کلیک کنید؛ برای برداشتن دوباره کلیک کنید.",
  "layout.reg.searchButton": "جستجو",
  "layout.reg.searching": "در حال جستجوی «{query}»…",
  "layout.acc.osmTitle": "مکان‌ها از OpenStreetMap",
  "layout.acc.osmHint": "انواع مکان‌هایی را که فرصت به شمار می‌آیند برگزینید.",
  "layout.acc.pointsTitle": "نقطه‌های شما روی نقشه",
  "layout.acc.pointsHint":
    "مکان‌هایی را که در داده‌های نقشه نیستند، مانند درمانگاه، مدرسه یا کارفرمای بزرگ، همراه با نوعشان اضافه کنید.",
  "layout.acc.addPoint": "افزودن نقطهٔ مقصد",
  "layout.acc.placing": "روی نقشه در جای مکان کلیک کنید (Esc برای توقف)",
  "layout.acc.newPoint": "نقطهٔ مقصد تازه",
  "layout.acc.category": "نوع",
  "layout.acc.description": "توضیح",
  "layout.acc.savePoint": "افزودن نقطه",
  "layout.acc.removePoint": "حذف {name}",
  "layout.acc.cat.health": "سلامت",
  "layout.acc.cat.education": "آموزش",
  "layout.acc.cat.work": "کار",
  "layout.acc.cat.shopping": "خرید",
  "layout.acc.cat.leisure": "تفریح",
  "layout.acc.cat.other": "سایر",
};
