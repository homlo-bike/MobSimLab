import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (fa). */
export const resultsFa = {
  "results.saved": "همراه پروژه ذخیره شد.",
  "results.savedAt": "همراه پروژه ذخیره شد، محاسبه در {when}.",
  "results.stale": "قدیمی: از زمان محاسبه، چیزی که به آن وابسته است تغییر کرده است.",
  "results.staleAt": "قدیمی: از زمان محاسبه در {when}، چیزی که به آن وابسته است تغییر کرده است.",
  "results.recalculate": "محاسبهٔ دوباره",
  "results.recalculating": "در حال محاسبهٔ دوباره…",
  "results.saveFailed": "ذخیره همراه پروژه ممکن نشد: {error}",
  "results.noRun":
    "هنوز شبیه‌سازی کاملی از {scenario} نیست: تا اجرای یکی، تعداد مسافران از برآوردهای فرمولی می‌آید.",
  "results.openSimLab": "باز کردن Sim Lab",
  "results.fromRun": "تعداد مسافران از شبیه‌سازی کامل {when}.",
  "results.fromOlderRun": "تعداد مسافران از شبیه‌سازی کامل {when}، انتخاب‌شده در Sim Lab (نه جدیدترین).",
  "results.changedSinceRun":
    "پروژه از زمان شبیه‌سازی کامل {when} تغییر کرده است: برای به‌روزرسانی جدول‌ها آن را دوباره در Sim Lab اجرا کنید.",
  "results.calculating": "در حال محاسبه",
  "results.step.railway": "در حال ساخت راه‌آهن",
  "results.step.service": "در حال برنامه‌ریزی سرویس روزهای کاری",
  "results.step.timetable": "در حال برنامه‌ریزی جدول زمانی: {day}",
  "results.step.timetables": "در حال برنامه‌ریزی جدول‌های زمانی",
  "results.step.costs": "در حال محاسبهٔ مقادیر برای هزینه‌ها",
  "results.step.benefits": "در حال محاسبهٔ زمان سفر برای منافع",
  "results.timeLeft": "حدود {time} مانده",
  "results.sec": "{n} ث",
  "results.min": "{n} دقیقه",
  "results.waitingMapData": "در انتظار داده‌های نقشه از OpenStreetMap",
  "results.done": "انجام شد",
  "results.staleBar":
    "جدول‌ها، هزینه‌ها، برنامه‌های حرکت و شِما قدیمی هستند: پروژه پس از محاسبه تغییر کرده است.",
  "results.notCalculated": "هنوز محاسبه نشده: هنوز چیزی از این راه‌آهن محاسبه نشده است.",
  "results.notCalculatedRun":
    "هنوز محاسبه نشده: هنوز چیزی از این راه‌آهن محاسبه نشده است. برای محاسبه، در Sim Lab اجرا کنید.",
  "results.staleBarRun":
    "جدول‌ها، هزینه‌ها، برنامه‌های حرکت و شِما قدیمی هستند: پروژه پس از محاسبه تغییر کرده است. برای به‌روزرسانی، در Sim Lab اجرا کنید.",
} satisfies ResultsMessages;
