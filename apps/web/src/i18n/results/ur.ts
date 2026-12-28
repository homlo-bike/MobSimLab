import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (ur). */
export const resultsUr = {
  "results.saved": "پروجیکٹ کے ساتھ محفوظ کیا گیا۔",
  "results.savedAt": "پروجیکٹ کے ساتھ محفوظ کیا گیا، {when} کو حساب کیا گیا۔",
  "results.stale": "پرانا: حساب کے بعد سے جس پر یہ منحصر ہے اس میں تبدیلی آئی ہے۔",
  "results.staleAt": "پرانا: {when} کے حساب کے بعد سے جس پر یہ منحصر ہے اس میں تبدیلی آئی ہے۔",
  "results.recalculate": "دوبارہ حساب کریں",
  "results.recalculating": "دوبارہ حساب ہو رہا ہے…",
  "results.saveFailed": "پروجیکٹ کے ساتھ محفوظ نہیں ہو سکا: {error}",
  "results.noRun":
    "{scenario} کی ابھی کوئی مکمل سمولیشن نہیں: جب تک ایک نہ چلے، مسافروں کی تعداد فارمولا اندازوں سے آتی ہے۔",
  "results.openSimLab": "Sim Lab کھولیں",
  "results.fromRun": "مسافروں کی تعداد {when} کی مکمل سمولیشن سے۔",
  "results.fromOlderRun": "مسافروں کی تعداد {when} کی مکمل سمولیشن سے، Sim Lab میں منتخب (تازہ ترین نہیں)۔",
  "results.changedSinceRun":
    "منصوبہ {when} کی مکمل سمولیشن کے بعد بدل گیا ہے: جدولیں تازہ کرنے کے لیے اسے Sim Lab میں دوبارہ چلائیں۔",
  "results.calculating": "حساب ہو رہا ہے",
  "results.step.railway": "ریلوے بنائی جا رہی ہے",
  "results.step.service": "ہفتے کے دنوں کی سروس کی منصوبہ بندی ہو رہی ہے",
  "results.step.timetable": "ٹائم ٹیبل کی منصوبہ بندی ہو رہی ہے: {day}",
  "results.step.timetables": "ٹائم ٹیبلز کی منصوبہ بندی ہو رہی ہے",
  "results.step.costs": "لاگت کے لیے مقداروں کا حساب ہو رہا ہے",
  "results.step.benefits": "فوائد کے لیے سفر کے اوقات کا حساب ہو رہا ہے",
  "results.timeLeft": "تقریباً {time} باقی",
  "results.sec": "{n} سیکنڈ",
  "results.min": "{n} منٹ",
  "results.waitingMapData": "OpenStreetMap سے نقشے کے ڈیٹا کا انتظار ہے",
  "results.done": "مکمل",
  "results.staleBar": "جدولیں، لاگتیں، ٹائم ٹیبل اور خاکہ پرانے ہیں: حساب کے بعد منصوبہ بدل گیا ہے۔",
  "results.notCalculated": "ابھی حساب نہیں ہوا: اس ریلوے سے ابھی تک کچھ بھی حساب نہیں کیا گیا۔",
  "results.notCalculatedRun":
    "ابھی حساب نہیں ہوا: اس ریلوے سے ابھی تک کچھ بھی حساب نہیں کیا گیا۔ حساب کے لیے Sim Lab میں چلائیں۔",
  "results.staleBarRun":
    "جدولیں، لاگتیں، ٹائم ٹیبل اور خاکہ پرانے ہیں: حساب کے بعد منصوبہ بدل گیا ہے۔ انہیں تازہ کرنے کے لیے Sim Lab میں چلائیں۔",
} satisfies ResultsMessages;
