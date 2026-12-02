import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (fa). */
export const consoleFa = {
  "console.tag.log": "گزارش",
  "console.tag.serverLog": "سرور",
  "console.tag.webLog": "برنامهٔ وب",
  "console.resize": "برای تغییر ارتفاع کنسول بکشید",
  "settings.consoleLogs": "نمایش گزارش‌ها در کنسول",
  "settings.consoleLogs.about": "خطوط گزارش سرور و این برنامهٔ وب، برای یافتن مشکل",
  "settings.webLogLevel": "سطح گزارش برنامهٔ وب",
  "settings.serverLogLevel.adminOnly":
    "سرور خطوط را از سطح گزارش خود به بالا می‌نویسد. فقط مدیر می‌تواند آن را تغییر دهد.",
  "console.source.calculations": "محاسبات",
  "console.run.capacity": "آزمون ظرفیت",
  "console.run.sweep": "سری تنظیمات",
  "console.run.road": "شبیه‌سازی جاده",
  "console.run.calendar": "اجرای تقویم",
  "console.run.demand": "مدل تقاضا",
  "console.run.queued": "{job} منتظر سرور است.",
  "console.run.running": "{job} روی سرور شروع شد.",
  "console.run.progress": "{job}: {percent}٪ انجام شد.",
  "console.run.ready": "{job} آماده است.",
  "console.run.cancelled": "{job} لغو شد.",
  "console.run.deleted": "{job} حذف شد.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
