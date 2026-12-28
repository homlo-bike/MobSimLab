import type { FitMessages } from "./en";

/** Fit report messages (ar). */
export const fitAr = {
  "tnav.demand.fit": "ملاءمة النموذج",
  "fit.title": "ملاءمة النموذج",
  "fit.intro":
    "يقارن صعود الركاب في يوم عمل من المحاكاة الكاملة بما رُصد. قيمة GEH أقل من 5 تعني تطابقًا جيدًا؛ وتُوزَّع أرقام اليوم على {hours} ساعة لذلك، لأن GEH وُضع للتدفقات الساعية.",
  "fit.noRun": "شغّل محاكاة كاملة مع عدد الركاب في Sim Lab للمقارنة.",
  "fit.nothing": "لا شيء مرصود بعد. ارفع عدّات مرصودة أو اكتب أدناه الصعود لكل محطة.",
  "fit.counts": "العدّات المرصودة",
  "fit.stations": "الصعود المكتوب",
  "fit.col.set": "المرصودات",
  "fit.col.compared": "المقارَنة",
  "fit.col.geh": "GEH أقل من 5",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} من {total}",
  "fit.col.item": "خط أو محطة",
  "fit.col.observed": "المرصود",
  "fit.col.modelled": "النموذج",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "خط",
  "fit.kind.stop": "محطة",
  "fit.notInRun": "ليس في التشغيل",
  "fit.rows": "كل عدّة ({n})",
  "fit.rowsTyped": "كل محطة ({n})",
  "fit.shares": "حصص الوسائط",
  "fit.col.mode": "الوسيلة",
  "fit.mode.transit": "النقل العام",
  "fit.mode.car": "السيارة",
  "fit.mode.walk": "المشي",
  "fit.mode.cycle": "الدراجة",
  "fit.carKm": "متوسط رحلة السيارة",
  "fit.upload": "رفع عدّات CSV",
  "fit.uploadHelp":
    "أعمدة kind (line أو stop) وid (معرّف أو اسم) والصعود في يوم عمل. يحلّ محل العدّات المحفوظة سابقًا، وتُعايَر تشغيلات Sim Lab عليها.",
  "fit.remove": "إزالة العدّات",
} satisfies FitMessages;
