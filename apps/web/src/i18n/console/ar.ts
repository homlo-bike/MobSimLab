import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (ar). */
export const consoleAr = {
  "console.tag.log": "السجل",
  "console.tag.serverLog": "الخادم",
  "console.tag.webLog": "تطبيق الويب",
  "console.resize": "اسحب لتغيير ارتفاع وحدة التحكم",
  "settings.consoleLogs": "عرض السجلات في وحدة التحكم",
  "settings.consoleLogs.about": "أسطر سجل الخادم وتطبيق الويب هذا، لتتبع مشكلة",
  "settings.webLogLevel": "مستوى سجل تطبيق الويب",
  "settings.serverLogLevel.adminOnly": "يكتب الخادم الأسطر بدءًا من مستوى سجله. لا يغيّره إلا مسؤول.",
  "console.source.calculations": "الحسابات",
  "console.run.capacity": "اختبار السعة",
  "console.run.sweep": "سلسلة إعدادات",
  "console.run.road": "محاكاة الطرق",
  "console.run.calendar": "تشغيل التقويم",
  "console.run.demand": "نموذج الطلب",
  "console.run.queued": "{job} بانتظار الخادم.",
  "console.run.running": "بدأ {job} على الخادم.",
  "console.run.progress": "{job}: اكتمل {percent}٪.",
  "console.run.ready": "{job} جاهز.",
  "console.run.cancelled": "أُلغي {job}.",
  "console.run.deleted": "حُذف {job}.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
