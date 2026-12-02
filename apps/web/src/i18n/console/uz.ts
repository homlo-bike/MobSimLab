import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (uz). */
export const consoleUz = {
  "console.tag.log": "Jurnal",
  "console.tag.serverLog": "Server",
  "console.tag.webLog": "Veb-ilova",
  "console.resize": "Konsol balandligini o‘zgartirish uchun torting",
  "settings.consoleLogs": "Jurnallarni konsolda ko‘rsatish",
  "settings.consoleLogs.about": "Muammoni topish uchun server va ushbu veb-ilovaning jurnal qatorlari",
  "settings.webLogLevel": "Veb-ilova jurnal darajasi",
  "settings.serverLogLevel.adminOnly":
    "Server qatorlarni o‘z jurnal darajasidan boshlab yozadi. Uni faqat administrator o‘zgartira oladi.",
  "console.source.calculations": "Hisob-kitoblar",
  "console.run.capacity": "Sig‘im sinovi",
  "console.run.sweep": "Sozlamalar seriyasi",
  "console.run.road": "Yo‘l simulyatsiyasi",
  "console.run.calendar": "Taqvim bo‘yicha ishga tushirish",
  "console.run.demand": "Talab modeli",
  "console.run.queued": "{job} serverni kutmoqda.",
  "console.run.running": "{job} serverda boshlandi.",
  "console.run.progress": "{job}: {percent}% bajarildi.",
  "console.run.ready": "{job} tayyor.",
  "console.run.cancelled": "{job} bekor qilindi.",
  "console.run.deleted": "{job} o‘chirildi.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
