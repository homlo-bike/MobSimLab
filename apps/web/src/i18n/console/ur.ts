import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (ur). */
export const consoleUr = {
  "console.tag.log": "لاگ",
  "console.tag.serverLog": "سرور",
  "console.tag.webLog": "ویب ایپ",
  "console.resize": "کنسول کی اونچائی بدلنے کے لیے گھسیٹیں",
  "settings.consoleLogs": "کنسول میں لاگ دکھائیں",
  "settings.consoleLogs.about": "سرور اور اس ویب ایپ کی لاگ لائنیں، کوئی مسئلہ ڈھونڈنے کے لیے",
  "settings.webLogLevel": "ویب ایپ کی لاگ سطح",
  "settings.serverLogLevel.adminOnly": "سرور اپنی لاگ سطح سے لائنیں لکھتا ہے۔ صرف منتظم اسے بدل سکتا ہے۔",
  "console.source.calculations": "حسابات",
  "console.run.capacity": "گنجائش کا ٹیسٹ",
  "console.run.sweep": "ترتیبات کی سیریز",
  "console.run.road": "سڑک کی نقالی",
  "console.run.calendar": "کیلنڈر رن",
  "console.run.demand": "طلب کا ماڈل",
  "console.run.queued": "{job} سرور کا انتظار کر رہا ہے۔",
  "console.run.running": "{job} سرور پر شروع ہو گیا۔",
  "console.run.progress": "{job}: {percent}% مکمل۔",
  "console.run.ready": "{job} تیار ہے۔",
  "console.run.cancelled": "{job} منسوخ کر دیا گیا۔",
  "console.run.deleted": "{job} حذف کر دیا گیا۔",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
