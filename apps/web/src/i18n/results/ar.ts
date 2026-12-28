import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (ar). */
export const resultsAr = {
  "results.saved": "محفوظ مع المشروع.",
  "results.savedAt": "محفوظ مع المشروع، حُسب في {when}.",
  "results.stale": "قديم: تغيّر شيء يعتمد عليه منذ حسابه.",
  "results.staleAt": "قديم: تغيّر شيء يعتمد عليه منذ حسابه في {when}.",
  "results.recalculate": "إعادة الحساب",
  "results.recalculating": "جارٍ إعادة الحساب…",
  "results.saveFailed": "تعذّر الحفظ مع المشروع: {error}",
  "results.noRun":
    "لا توجد محاكاة كاملة لـ {scenario} بعد: يأتي عدد الركاب من تقديرات الصيغ حتى تُشغَّل واحدة.",
  "results.openSimLab": "افتح Sim Lab",
  "results.fromRun": "عدد الركاب من المحاكاة الكاملة بتاريخ {when}.",
  "results.fromOlderRun": "عدد الركاب من المحاكاة الكاملة بتاريخ {when}، المختارة في Sim Lab (ليست الأحدث).",
  "results.changedSinceRun":
    "تغيّر المشروع منذ المحاكاة الكاملة بتاريخ {when}: شغّلها مجددًا في Sim Lab لتحديث الجداول.",
  "results.calculating": "جارٍ الحساب",
  "results.step.railway": "جارٍ بناء السكة الحديدية",
  "results.step.service": "جارٍ تخطيط خدمة أيام العمل",
  "results.step.timetable": "جارٍ تخطيط الجدول الزمني: {day}",
  "results.step.timetables": "جارٍ تخطيط الجداول الزمنية",
  "results.step.costs": "جارٍ حساب الكميات للتكاليف",
  "results.step.benefits": "جارٍ حساب أزمنة الرحلات للمنافع",
  "results.timeLeft": "بقي نحو {time}",
  "results.sec": "{n} ث",
  "results.min": "{n} د",
  "results.waitingMapData": "بانتظار بيانات الخريطة من OpenStreetMap",
  "results.done": "تم",
  "results.staleBar": "الجداول والتكاليف وجداول المواعيد والمخطط قديمة: تغيّر المشروع منذ حسابها.",
  "results.notCalculated": "لم يُحسب بعد: لم يُحسب أي شيء من هذه السكة الحديدية حتى الآن.",
  "results.notCalculatedRun":
    "لم يُحسب بعد: لم يُحسب أي شيء من هذه السكة الحديدية حتى الآن. شغّل في Sim Lab لحسابه.",
  "results.staleBarRun":
    "الجداول والتكاليف وجداول المواعيد والمخطط قديمة: تغيّر المشروع منذ حسابها. شغّل في Sim Lab لتحديثها.",
} satisfies ResultsMessages;
