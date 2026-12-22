import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (ar). */
export const dataLimitsAr = {
  "dl.tab": "حدود البيانات",
  "dl.intro":
    "الحجم الأقصى لمنطقة المشروع وبيانات خرائطها والملفات المرفوعة؛ يسري التغيير فورًا من دون إعادة تشغيل. أما الحدود التي تحمي الخادم نفسه، مثل الذاكرة ومهل الانتظار، فتبقى في إعدادات الخادم.",
  "dl.osmMaxAreaKm2": "منطقة استيراد OSM",
  "dl.osmPbfMaxMb": "حجم ملف OSM",
  "dl.areaMaxMb": "بيانات منطقة المشروع",
  "dl.demMaxAreaKm2": "منطقة استيراد الارتفاعات",
  "dl.demUploadMaxMb": "حجم ملف الارتفاعات",
  "dl.populationMaxAreaKm2": "منطقة استيراد السكان",
  "dl.populationUploadMb": "حجم ملف السكان",
  "dl.mslabMaxMb": "حجم ملف المشروع",
  "dl.unitKm2": "كم²",
  "dl.unitMb": "م.ب",
  "dl.inForceOwn": "الساري: {value} {unit}، مضبوط هنا.",
  "dl.inForceDefault": "الساري: {value} {unit}، القيمة الافتراضية للخادم.",
  "dl.serverDefault": "القيمة الافتراضية للخادم: {value} ‏({env}).",
  "dl.range": "المسموح: من {min} إلى {max}.",
  "dl.emptyHint":
    "اترك الحقل فارغًا لاستخدام القيمة الافتراضية للخادم. يحتاج بلد كامل بالتفاصيل الكاملة إلى عشرات الغيغابايتات: ارسم الممرات بخيار «الطرق الرئيسية والسكك الحديدية فقط».",
} satisfies DataLimitsMessages;
