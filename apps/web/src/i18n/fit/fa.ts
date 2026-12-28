import type { FitMessages } from "./en";

/** Fit report messages (fa). */
export const fitFa = {
  "tnav.demand.fit": "برازش مدل",
  "fit.title": "برازش مدل",
  "fit.intro":
    "سوار شدن‌های روز کاری شبیه‌سازی کامل را با مقادیر مشاهده‌شده مقایسه می‌کند. GEH زیر ۵ تطابق خوبی است؛ برای آن ارقام روزانه بر {hours} ساعت پخش می‌شوند، چون GEH برای جریان‌های ساعتی است.",
  "fit.noRun": "برای مقایسه، در Sim Lab یک شبیه‌سازی کامل با تعداد مسافر اجرا کنید.",
  "fit.nothing":
    "هنوز چیزی مشاهده نشده است. شمارش‌های مشاهده‌شده را بارگذاری کنید یا سوار شدن‌ها را برای هر ایستگاه در زیر وارد کنید.",
  "fit.counts": "شمارش‌های مشاهده‌شده",
  "fit.stations": "سوار شدن‌های واردشده",
  "fit.col.set": "مشاهدات",
  "fit.col.compared": "مقایسه‌شده",
  "fit.col.geh": "GEH زیر ۵",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} از {total}",
  "fit.col.item": "خط یا ایستگاه",
  "fit.col.observed": "مشاهده‌شده",
  "fit.col.modelled": "مدل",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "خط",
  "fit.kind.stop": "ایستگاه",
  "fit.notInRun": "در اجرا نیست",
  "fit.rows": "هر شمارش ({n})",
  "fit.rowsTyped": "هر ایستگاه ({n})",
  "fit.shares": "سهم شیوه‌ها",
  "fit.col.mode": "شیوه",
  "fit.mode.transit": "حمل‌ونقل عمومی",
  "fit.mode.car": "خودرو",
  "fit.mode.walk": "پیاده",
  "fit.mode.cycle": "دوچرخه",
  "fit.carKm": "میانگین سفر خودرو",
  "fit.upload": "بارگذاری شمارش CSV",
  "fit.uploadHelp":
    "ستون‌های kind (line یا stop)، id (شناسه یا نام) و سوار شدن روز کاری. جایگزین شمارش‌های ذخیره‌شده قبلی می‌شود و اجراهای Sim Lab بر آن‌ها کالیبره می‌شوند.",
  "fit.remove": "حذف شمارش‌ها",
} satisfies FitMessages;
