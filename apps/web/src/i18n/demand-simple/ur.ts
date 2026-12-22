import type { demandSimpleEn } from "./en";

/** ur messages of the simplified demand model; see ./en.ts. */
export const demandSimpleUr: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "خلاصہ",
  "dem2.riders": "مسافر",
  "dem2.people": "آبادی",
  "dem2.jobs": "ملازمتیں",
  "dem2.trips": "کام کے دن سفر",
  "dem2.quick": "فوری تخمینہ",
  "dem2.fromRegions": "{count} زون آپ کے علاقوں کے اعداد استعمال کرتے ہیں۔",
  "dzone2.none": "ابھی کوئی زون نہیں: ایک لائن شائع کریں۔",
  "dem2.quickRun": "فوری رن",
  "dem2.quickDone": "{when} کا فوری رن۔",
  "dem2.quickNote":
    "{zones} بڑے زونز پر فوری رن، جائزے کے فوائد کے بغیر: مسافروں کا ایک اندازہ۔ منصوبے کے مسافروں کے لیے مکمل رن استعمال کریں۔",
  "dem2.quickTag": "، فوری رن",
};
