import type { demandSimpleEn } from "./en";

/** bn messages of the simplified demand model; see ./en.ts. */
export const demandSimpleBn: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "সারসংক্ষেপ",
  "dem2.riders": "যাত্রী",
  "dem2.people": "জনসংখ্যা",
  "dem2.jobs": "চাকরি",
  "dem2.trips": "কর্মদিবসে যাত্রা",
  "dem2.quick": "দ্রুত অনুমান",
  "dem2.fromRegions": "{count}টি জোন আপনার অঞ্চলের সংখ্যা ব্যবহার করে।",
  "dzone2.none": "এখনো কোনো জোন নেই: লাইনগুলো Sim Lab-এ চালান।",
};
