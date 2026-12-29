import type { FitMessages } from "./en";

/** Fit report messages (uz). */
export const fitUz = {
  "tnav.demand.fit": "Model mosligi",
  "fit.title": "Model mosligi",
  "fit.intro":
    "To'liq simulyatsiyaning ish kunidagi chiqishlarini kuzatilganlar bilan solishtiradi. 5 dan past GEH yaxshi moslik; GEH soatlik oqimlar uchun bo'lgani sababli kunlik qiymatlar {hours} soatga taqsimlanadi.",
  "fit.noRun": "Solishtirish uchun Sim Lab'da yo'lovchilar bilan to'liq simulyatsiyani ishga tushiring.",
  "fit.nothing": "Hozircha hech narsa kuzatilmagan. Quyida har bir bekat bo‘yicha chiqishlarni kiriting.",
  "fit.counts": "Kuzatilgan sanoqlar",
  "fit.stations": "Kiritilgan chiqishlar",
  "fit.col.set": "Kuzatuvlar",
  "fit.col.compared": "Solishtirildi",
  "fit.col.geh": "GEH 5 dan past",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{total} dan {matched}",
  "fit.col.item": "Liniya yoki bekat",
  "fit.col.observed": "Kuzatilgan",
  "fit.col.modelled": "Model",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "Liniya",
  "fit.kind.stop": "Bekat",
  "fit.notInRun": "Hisobda yo'q",
  "fit.rows": "Har bir sanoq ({n})",
  "fit.rowsTyped": "Har bir bekat ({n})",
  "fit.shares": "Transport turlari ulushi",
  "fit.col.mode": "Transport turi",
  "fit.mode.transit": "Jamoat transporti",
  "fit.mode.car": "Avtomobil",
  "fit.mode.walk": "Piyoda",
  "fit.mode.cycle": "Velosiped",
  "fit.carKm": "O'rtacha avtomobil safari",
  "fit.typedHelp": "Sim Lab hisoblari har bir bekat uchun kiritilgan chiqishlarga kalibrlanadi.",
  "fit.remove": "Sanoqlarni o'chirish",
  "fit.removeConfirm":
    "Import qilingan barcha {count} ta sanoq o‘chirilsinmi? Ularni qayta faqat AI agent import qila oladi.",
} satisfies FitMessages;
