import type { FitMessages } from "./en";

/** Fit report messages (ur). */
export const fitUr = {
  "tnav.demand.fit": "ماڈل کی مطابقت",
  "fit.title": "ماڈل کی مطابقت",
  "fit.intro":
    "مکمل سمولیشن کے کام کے دن کے سوار ہونے والوں کا مشاہدہ شدہ سے موازنہ کرتا ہے۔ 5 سے کم GEH اچھی مطابقت ہے؛ اس کے لیے دن کے اعداد {hours} گھنٹوں پر پھیلائے جاتے ہیں، کیونکہ GEH گھنٹہ وار بہاؤ کے لیے ہے۔",
  "fit.noRun": "موازنے کے لیے Sim Lab میں مسافروں کی تعداد کے ساتھ مکمل سمولیشن چلائیں۔",
  "fit.nothing": "ابھی کچھ مشاہدہ نہیں ہوا۔ مشاہدہ شدہ گنتیاں اپ لوڈ کریں یا نیچے ہر اسٹاپ کے سوار لکھیں۔",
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
  "fit.upload": "گنتیاں اپ لوڈ CSV",
  "fit.uploadHelp":
    "کالم kind (line یا stop)، id (شناخت یا نام) اور کام کے دن کے سوار۔ یہ پہلے محفوظ گنتیوں کی جگہ لیتا ہے، اور Sim Lab کے رن انہی پر کیلیبریٹ ہوتے ہیں۔",
  "fit.remove": "گنتیاں ہٹائیں",
} satisfies FitMessages;
