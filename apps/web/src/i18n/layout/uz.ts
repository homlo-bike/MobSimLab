import type { layoutEn } from "./en";

/** uz messages of the reworked project layout; see ./en.ts. */
export const layoutUz: Record<keyof typeof layoutEn, string> = {
  "layout.story": "Hikoya rejimi",
  "layout.storyExit": "Hikoya rejimidan chiqish",
  "layout.street.create": "Liniya yaratish",
  "layout.street.close": "Liniyani yopish",
  "layout.rail.split": "Yo‘lni bo‘lish",
  "layout.rail.join": "Yo‘llarni birlashtirish",
  "layout.rail.selectFirst": "Select a track first",
  "layout.rail.hint.split": "Tanlangan yo‘lni ikkiga bo‘linadigan joyidan bosing.",
  "layout.rail.joined": "Yo‘llar {a} yo‘lga birlashtirildi.",
  "layout.rail.changeoverOnEnd": "Tizim almashinuvi yo‘l uchiga qo‘yiladi: yo‘lning uchini bosing.",
  "layout.setup.latchHint":
    "Ko‘chalar yoki chorrahalarni tanlash uchun ularni bosing; olib tashlash uchun yana bosing.",
  "layout.reg.searchButton": "Qidirish",
  "layout.reg.searching": "“{query}” qidirilmoqda…",
  "layout.acc.osmTitle": "OpenStreetMap’dagi joylar",
  "layout.acc.osmHint": "Qaysi turdagi joylar imkoniyat deb hisoblanishini tanlang.",
  "layout.acc.pointsTitle": "Xaritadagi nuqtalaringiz",
  "layout.acc.pointsHint":
    "Xarita ma’lumotlarida yo‘q joylarni, masalan, klinika, maktab yoki yirik ish beruvchini, turi bilan qo‘shing.",
  "layout.acc.addPoint": "Manzil nuqtasini qo‘shish",
  "layout.acc.placing": "Joy turgan yerda xaritani bosing (to‘xtatish uchun Esc)",
  "layout.acc.newPoint": "Yangi manzil nuqtasi",
  "layout.acc.category": "Turi",
  "layout.acc.description": "Tavsif",
  "layout.acc.savePoint": "Nuqta qo‘shish",
  "layout.acc.removePoint": "{name}ni olib tashlash",
  "layout.acc.cat.health": "Sog‘liq",
  "layout.acc.cat.education": "Ta’lim",
  "layout.acc.cat.work": "Ish",
  "layout.acc.cat.shopping": "Xarid",
  "layout.acc.cat.leisure": "Dam olish",
  "layout.acc.cat.other": "Boshqa",
};
