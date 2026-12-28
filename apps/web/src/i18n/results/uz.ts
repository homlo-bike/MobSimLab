import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (uz). */
export const resultsUz = {
  "results.saved": "Loyiha bilan saqlangan.",
  "results.savedAt": "Loyiha bilan saqlangan, {when} da hisoblangan.",
  "results.stale": "Eskirgan: hisoblangandan beri u bog‘liq bo‘lgan narsa o‘zgardi.",
  "results.staleAt": "Eskirgan: {when} da hisoblangandan beri u bog‘liq bo‘lgan narsa o‘zgardi.",
  "results.recalculate": "Qayta hisoblash",
  "results.recalculating": "Qayta hisoblanmoqda…",
  "results.saveFailed": "Loyiha bilan saqlab bo‘lmadi: {error}",
  "results.noRun":
    "{scenario} uchun hali to'liq simulyatsiya yo'q: biri ishga tushirilmaguncha yo'lovchilar soni formula baholaridan olinadi.",
  "results.openSimLab": "Sim Lab'ni ochish",
  "results.fromRun": "Yo'lovchilar soni {when} dagi to'liq simulyatsiyadan.",
  "results.fromOlderRun":
    "Yo'lovchilar soni {when} dagi to'liq simulyatsiyadan, Sim Lab'da tanlangan (eng yangisi emas).",
  "results.changedSinceRun":
    "Loyiha {when} dagi to'liq simulyatsiyadan keyin o'zgardi: jadvallarni yangilash uchun uni Sim Lab'da qayta ishga tushiring.",
  "results.calculating": "Hisoblanmoqda",
  "results.step.railway": "Temir yo‘l qurilmoqda",
  "results.step.service": "Ish kunlari qatnovi rejalashtirilmoqda",
  "results.step.timetable": "Jadval rejalashtirilmoqda: {day}",
  "results.step.timetables": "Jadvallar rejalashtirilmoqda",
  "results.step.costs": "Xarajatlar uchun hajmlar hisoblanmoqda",
  "results.step.benefits": "Foyda uchun yo‘l vaqti hisoblanmoqda",
  "results.timeLeft": "taxminan {time} qoldi",
  "results.sec": "{n} s",
  "results.min": "{n} daq",
  "results.waitingMapData": "OpenStreetMap xarita ma’lumotlari kutilmoqda",
  "results.done": "Tayyor",
  "results.staleBar":
    "Jadvallar, xarajatlar, qatnov jadvallari va sxema eskirgan: hisoblashdan keyin loyiha oʻzgardi.",
  "results.notCalculated": "Hali hisoblanmagan: bu temir yo‘l bo‘yicha hali hech narsa hisoblanmagan.",
  "results.notCalculatedRun":
    "Hali hisoblanmagan: bu temir yo‘l bo‘yicha hali hech narsa hisoblanmagan. Hisoblash uchun Sim Lab'da ishga tushiring.",
  "results.staleBarRun":
    "Jadvallar, xarajatlar, qatnov jadvallari va sxema eskirgan: hisoblashdan keyin loyiha oʻzgardi. Yangilash uchun Sim Lab'da ishga tushiring.",
} satisfies ResultsMessages;
