import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (ur). */
export const dataLimitsUr = {
  "dl.tab": "ڈیٹا کی حدیں",
  "dl.intro":
    "کسی پروجیکٹ کا علاقہ، اس کا نقشہ ڈیٹا اور اپ لوڈ کی گئی فائلیں کتنی بڑی ہو سکتی ہیں؛ تبدیلی فوراً، دوبارہ شروع کیے بغیر، لاگو ہوتی ہے۔ جو حدیں خود سرور کی حفاظت کرتی ہیں، جیسے میموری اور ٹائم آؤٹ، سرور کی ترتیبات میں رہتی ہیں۔",
  "dl.osmMaxAreaKm2": "OSM درآمدی علاقہ",
  "dl.osmPbfMaxMb": "OSM فائل سائز",
  "dl.areaMaxMb": "پروجیکٹ علاقہ ڈیٹا",
  "dl.demMaxAreaKm2": "بلندی درآمدی علاقہ",
  "dl.demUploadMaxMb": "بلندی فائل سائز",
  "dl.populationMaxAreaKm2": "آبادی درآمدی علاقہ",
  "dl.populationUploadMb": "آبادی فائل سائز",
  "dl.mslabMaxMb": "پروجیکٹ فائل سائز",
  "dl.unitKm2": "مربع کلومیٹر",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "نافذ: {value} {unit}، یہاں مقرر۔",
  "dl.inForceDefault": "نافذ: {value} {unit}، سرور کی طے شدہ قدر۔",
  "dl.serverDefault": "سرور کی طے شدہ قدر: {value} ({env})۔",
  "dl.range": "اجازت: {min} سے {max} تک۔",
  "dl.emptyHint":
    "سرور کی طے شدہ قدر استعمال کرنے کے لیے خانہ خالی چھوڑ دیں۔ پورے ملک کو مکمل تفصیل میں دسیوں گیگا بائٹ درکار ہوتے ہیں: راہداریوں کو «صرف بڑی سڑکیں اور ریلوے» کے طور پر بنائیں۔",
} satisfies DataLimitsMessages;
