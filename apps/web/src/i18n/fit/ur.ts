import type { FitMessages } from "./en";

/** Fit report messages (ur). */
export const fitUr = {
  "tnav.demand.fit": "ماڈل کی مطابقت",
  "fit.title": "ماڈل کی مطابقت",
  "fit.intro":
    "مکمل سمولیشن کے کام کے دن کے سوار ہونے والوں کا مشاہدہ شدہ سے موازنہ کرتا ہے۔ 5 سے کم GEH اچھی مطابقت ہے؛ اس کے لیے دن کے اعداد {hours} گھنٹوں پر پھیلائے جاتے ہیں، کیونکہ GEH گھنٹہ وار بہاؤ کے لیے ہے۔",
  "fit.noRun": "موازنے کے لیے Sim Lab میں مسافروں کی تعداد کے ساتھ مکمل سمولیشن چلائیں۔",
  "fit.nothing": "ابھی کچھ مشاہدہ نہیں ہوا۔ نیچے ہر اسٹاپ پر سوار ہونے والے لکھیں۔",
  "fit.counts": "مشاہدہ شدہ گنتیاں",
  "fit.stations": "لکھے گئے سوار",
  "fit.col.set": "مشاہدات",
  "fit.col.compared": "موازنہ شدہ",
  "fit.col.geh": "GEH 5 سے کم",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{total} میں سے {matched}",
  "fit.col.item": "لائن یا اسٹاپ",
  "fit.col.observed": "مشاہدہ",
  "fit.col.modelled": "ماڈل",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "لائن",
  "fit.kind.stop": "اسٹاپ",
  "fit.notInRun": "رن میں نہیں",
  "fit.rows": "ہر گنتی ({n})",
  "fit.rowsTyped": "ہر اسٹاپ ({n})",
  "fit.shares": "ذرائع کے حصے",
  "fit.col.mode": "ذریعہ",
  "fit.mode.transit": "پبلک ٹرانسپورٹ",
  "fit.mode.car": "کار",
  "fit.mode.walk": "پیدل",
  "fit.mode.cycle": "سائیکل",
  "fit.carKm": "کار کا اوسط سفر",
  "fit.typedHelp": "Sim Lab کے رن ہر اسٹاپ کے لکھے گئے سوار ہونے والوں پر کیلیبریٹ ہوتے ہیں۔",
  "fit.remove": "گنتیاں ہٹائیں",
  "fit.removeConfirm":
    "درآمد کی گئی تمام {count} گنتیاں ہٹائیں؟ صرف ایک AI ایجنٹ انہیں دوبارہ درآمد کر سکتا ہے۔",
} satisfies FitMessages;
