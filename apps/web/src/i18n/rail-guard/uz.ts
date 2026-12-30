import type { RailGuardMessages } from "./en";

/** Rail guard messages (uz). */
export const railGuardUz = {
  "railGuard.title": "Agentlarning temir yo'lni saqlashi",
  "railGuard.help":
    "Temir yo'lni to'g'ridan-to'g'ri saqlaydigan har bir agent rioya qilishi kerak bo'lgan qoidalar. Shaxsning o'z saqlashlari hech qachon to'xtatilmaydi, o'zgarishlarini ko'rib chiqishga taklif qiladigan agentlar ham.",
  "railGuard.tracks": "Himoyalangan yo'llar",
  "railGuard.tracksHelp":
    "Agentlar o'zgartira yoki o'chira olmaydigan, ustiga strelka qo'sha, o'zgartira yoki o'chira olmaydigan yo'l identifikatorlari. Vergul bilan ajrating; bo'sh: yo'q.",
  "railGuard.move": "Bir saqlashda strelkaning eng katta siljishi, m",
  "railGuard.moveHelp": "Bo'sh: cheklovsiz.",
  "railGuard.cooldown": "Shaxs temir yo'lni saqlagandan keyingi tanaffus, daqiqa",
  "railGuard.cooldownHelp":
    "Shaxs saqlagandan keyin shuncha vaqt agentlar temir yo'lni saqlay olmaydi. Bo'sh: tanaffussiz.",
  "railGuard.saved": "Qoidalar saqlandi.",
  "railGuard.owners": "Bu qoidalarni faqat loyiha egalari o'zgartiradi.",
  "railGuard.badTracks": "Yo'l identifikatorlari vergul bilan ajratilgan butun sonlardir.",
} satisfies RailGuardMessages;
