import { simlabEn } from "./en";

/** fa messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabFa: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "کل سامانه یا یک بازه را روی کارگزار شبیه‌سازی کنید. کنسول هر گام را هنگام اجرا نشان می‌دهد.",
  "simlab.full": "شبیه‌سازی کامل",
  "simlab.period": "یک بازه",
  "simlab.check.capacity": "یافتن بیشینهٔ ظرفیت",
  "simlab.check.ridership": "برآورد مسافران",
  "simlab.check.peaks": "شبیه‌سازی اوج خیابان‌ها",
  "simlab.check.conflicts": "شمارش تداخل وسایل نقلیه",
  "simlab.run": "اجرای شبیه‌سازی",
  "simlab.noLines": "ابتدا خط اضافه کنید",
  "simlab.journeyFirst": "ابتدا یک شبیه‌سازی کامل اجرا کنید.",
  "simlab.step": "گام {n} از {total}: {step}",
  "simlab.step.calendar": "ارقام روز",
  "simlab.step.movement": "حرکت، {day}",
  "simlab.step.capacity": "ظرفیت، {period}",
  "simlab.step.road": "اوج خیابان، {peak}",
  "simlab.step.ridership": "تعداد مسافران",
  "simlab.ridership.full": "{trips} سفر در روز، {transit} مورد با حمل‌ونقل عمومی ({zones} ناحیه).",
  "simlab.ridership.quick":
    "برآورد سریع: {trips} سفر در روز، {transit} مورد با حمل‌ونقل عمومی ({zones} ناحیه، برای سرعت ادغام‌شده).",
  "simlab.ridership.note": "تعداد مسافران مدل‌سازی نشد: {note}.",
  "simlab.done": "شبیه‌سازی کامل شد.",
  "simlab.paused": "شبیه‌سازی مکث شد.",
  "simlab.stopped": "شبیه‌سازی متوقف شد.",
  "simlab.pause": "مکث",
  "simlab.resume": "ادامه",
  "simlab.saved": "شبیه‌سازی‌های ذخیره‌شده",
  "simlab.none": "هنوز شبیه‌سازی ذخیره‌شده‌ای نیست.",
  "simlab.status.paused": "مکث‌شده",
  "simlab.stopFirst": "ابتدا متوقفش کنید",
  "simlab.replay": "بازپخش",
  "simlab.day": "روز",
  "simlab.time": "زمان",
  "simlab.prefs.title": "شبیه‌سازی",
};
