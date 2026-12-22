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
  "dzone2.none": "এখনও কোনো জোন নেই: একটি লাইন প্রকাশ করুন।",
  "dem2.quickRun": "দ্রুত রান",
  "dem2.quickDone": "{when} এর দ্রুত রান।",
  "dem2.quickNote":
    "{zones}টি বড় জোনে দ্রুত রান, মূল্যায়নের সুবিধা ছাড়া: যাত্রীর একটি মোটামুটি ধারণা। প্রকল্পের যাত্রী সংখ্যার জন্য পূর্ণ রান ব্যবহার করুন।",
  "dem2.quickTag": ", দ্রুত রান",
};
