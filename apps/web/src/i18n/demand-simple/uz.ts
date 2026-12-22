import type { demandSimpleEn } from "./en";

/** uz messages of the simplified demand model; see ./en.ts. */
export const demandSimpleUz: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "Xulosa",
  "dem2.riders": "Yoʻlovchilar",
  "dem2.people": "Aholi",
  "dem2.jobs": "Ish oʻrinlari",
  "dem2.trips": "Ish kunidagi safarlar",
  "dem2.quick": "Tezkor baho",
  "dem2.fromRegions": "{count} ta zona hududlaringiz raqamlaridan foydalanadi.",
  "dzone2.none": "Hali zonalar yoʻq: liniyani eʼlon qiling.",
  "dem2.quickRun": "Tezkor ishga tushirish",
  "dem2.quickDone": "{when} tezkor ishga tushirilgan.",
  "dem2.quickNote":
    "{zones} ta kattaroq zonada tezkor ishga tushirish, baholash foydalarisiz: yo'lovchilar uchun taxminiy ko'rsatkich. Loyiha yo'lovchilari uchun to'liq ishga tushirishdan foydalaning.",
  "dem2.quickTag": ", tezkor ishga tushirish",
};
