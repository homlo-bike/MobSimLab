import type { MslabMessages } from "./en";

/** .mslab project file messages (ur). */
export const mslabUr = {
  "menu.saveMslab": "‎.mslab فائل کے طور پر محفوظ کریں",
  "home.openMslab": "‎.mslab فائل کھولیں",
  "home.openingMslab": "فائل کھل رہی ہے…",
  "home.openedMslab": "«{name}» کو نئے پروجیکٹ کے طور پر کھول دیا گیا۔",
  "home.leftOut": "شامل نہیں کیا گیا: {list}",
  "mslab.body":
    "پروجیکٹ کی ڈرائنگز، ترجیحات، منظرنامے اور پلگ اِنز ایک فائل میں محفوظ کرتا ہے جسے آپ کسی بھی MobSimLab میں دوبارہ کھول سکتے ہیں۔",
  "mslab.runs": "محفوظ شدہ سیمولیشن رنز بھی شامل کریں (فائل بڑی ہو جائے گی)",
  "mslab.map":
    "جامد ویور کے لیے نقشے کا ڈیٹا شامل کریں: منصوبے کے علاقے کی سڑکیں، عمارتیں، آبادی اور ملک کے اعداد و شمار (فائل بڑی ہوگی؛ چند منٹ لگ سکتے ہیں)",
  "static.empty":
    "اس سائٹ میں ابھی کوئی منصوبہ نہیں۔ ‎.mslab فائلیں projects فولڈر میں رکھیں اور tools/add-projects.mjs چلائیں۔",
  "mslab.save": "فائل محفوظ کریں",
  "savedFiles.title": "محفوظ شدہ پروجیکٹ فائلیں",
  "savedFiles.intro":
    "منتخب کریں کہ محفوظ کی گئی ‎.mslab فائل میں کیا شامل ہو۔ فائل سے کھولا گیا پروجیکٹ یہ ڈیٹا فوراً استعمال کرتا ہے۔ سائز فائل کمپریس ہونے سے پہلے کے ہیں۔",
  "savedFiles.refresh": "تازہ کریں",
  "savedFiles.loadFailed": "سائز لوڈ نہیں ہو سکے۔",
  "savedFiles.whenSaving": "فائل محفوظ کرتے وقت بنتا ہے",
  "savedFiles.none": "ابھی کوئی نہیں",
  "savedFiles.from": "ماخذ: {source}",
  "savedFiles.at": "آخری تازہ کاری {date}",
  "savedFiles.update": "تازہ کریں",
  "savedFiles.updateOf": "{name} تازہ کریں",
  "savedFiles.always": "ہمیشہ محفوظ ہوتا ہے",
  "savedFiles.later": "ابھی فائلوں میں محفوظ نہیں ہوتا: بعد کی اپڈیٹ میں آئے گا",
  "savedFiles.include": "{name} کو محفوظ فائلوں میں شامل کریں",
  "savedFiles.total": "ابھی فائلوں میں محفوظ: کمپریشن سے پہلے {size}",
  "savedFiles.design": "ڈرائنگز اور ترتیبات",
  "savedFiles.vehicles": "اپنی گاڑیاں اور فلیٹ",
  "savedFiles.processed": "حساب شدہ نتائج (ٹائم ٹیبل، جدولیں، GIS، اسکیمیٹک)",
  "savedFiles.runs": "سمولیشن اور طلب کی رنز (OD میٹرکس کے ساتھ)",
  "savedFiles.comments": "تبصرے اور گفتگو",
  "savedFiles.history": "تبدیلیوں کی تاریخ",
  "savedFiles.osm": "پروجیکٹ علاقے کا OpenStreetMap ڈیٹا",
  "savedFiles.liveTiles": "نقشے کی ٹائلیں جو ٹولز نے براہِ راست حاصل کیں",
  "savedFiles.elevation": "بلندی",
  "savedFiles.population": "آبادی",
  "savedFiles.uploads": "آپ کی اپلوڈ کردہ نقشہ، بلندی اور آبادی کی فائلیں",
  "savedFiles.facts": "مقام کی معلومات (ملک، تعطیلات، موسم)",
  "savedFiles.economy": "معاشی ڈیٹا (عالمی بینک)",
  "savedFiles.otherFetched": "دیگر حاصل کردہ ڈیٹا (مشترکہ سائیکلیں، پانی کی گہرائی، مقامات)",
  "savedFiles.viewerMap": "جامد ویور کے لیے نقشے کا ڈیٹا",
  "mslab.results": "ٹولز کے حساب کردہ نتائج شامل کریں (پروجیکٹ دوبارہ حساب کے بغیر کھلتا ہے)",
  "mslab.vehicles": "پروجیکٹ کی اپنی گاڑیاں اور فلیٹ شامل کریں",
  "mslab.fromPrefs": "یہ انتخاب پروجیکٹ ترجیحات ← محفوظ شدہ پروجیکٹ فائلیں سے شروع ہوتے ہیں۔",
  "mslab.comments": "تبصرے اور ان کی گفتگو شامل کریں",
  "mslab.history": "تبدیل شدہ قدروں کی تاریخ شامل کریں",
  "mslab.fetched":
    "ڈاؤن لوڈ کیا گیا ڈیٹا شامل کریں (نقشے کی ٹائلیں، بلندی، آبادی، آب و ہوا اور معیشت کے اعداد)، جیسا کہ پروجیکٹ کی ترجیحات میں منتخب کیا گیا ہے",
  "mslab.fromFile": "پروجیکٹ فائل سے",
  "missingData.title": "وہ ڈیٹا جو فائل میں نہیں تھا",
  "missingData.body":
    "”{name}“ نیچے دیے گئے ڈیٹا کے بغیر کھولا گیا۔ جب تک آپ نہ کہیں کچھ ڈاؤن لوڈ نہیں ہوتا۔ ”ڈاؤن لوڈ“ پروجیکٹ کو اس جگہ کھولتا ہے جہاں سے آپ ڈاؤن لوڈ شروع کرتے ہیں۔",
  "missingData.download": "ڈاؤن لوڈ",
  "missingData.downloadOf": "{name} ڈاؤن لوڈ کریں",
  "missingData.later": "ابھی نہیں",
  "missingData.tooLarge":
    "فائل اس {max} سے بڑی ہے جو یہ MobSimLab کھولتا ہے، اس لیے یہ ان کے بغیر کھلی: {list}۔",
} satisfies MslabMessages;
