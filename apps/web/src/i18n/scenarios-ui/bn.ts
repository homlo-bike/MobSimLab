import type { scenariosUiEn } from "./en";

/** bn messages of project scenarios; see ./en.ts. */
export const scenariosUiBn: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "ডিফল্ট",
  "scn2.title": "পরিস্থিতি",
  "scn2.intro":
    "প্রতিটি পরিস্থিতি প্রকল্পের একটি পর্যায়। প্রতিটি বস্তু এক বা একাধিক পরিস্থিতির অংশ, যা এর সেটিংসে চিহ্নিত, তাই কিছুই দুবার আঁকা হয় না। মানচিত্র, সরঞ্জাম ও সারণি মানচিত্র স্তরে বেছে নেওয়া পরিস্থিতি দেখায়, আর নতুন বস্তু তাতেই যায়।",
  "scn2.nameOf": "{name}-এর নাম",
  "scn2.up": "{name} ওপরে সরান",
  "scn2.down": "{name} নিচে সরান",
  "scn2.archive": "সংরক্ষণাগারে রাখুন",
  "scn2.unarchive": "ফিরিয়ে আনুন",
  "scn2.archived": "সংরক্ষণাগারে",
  "scn2.deleteConfirm": "{name} মুছবেন? শুধু এরই বস্তুগুলোও মুছে যাবে।",
  "scn2.deleteYes": "মুছুন",
  "scn2.lastOne": "প্রতিটি প্রকল্পে অন্তত একটি পরিস্থিতি থাকে।",
  "scn2.new": "নতুন পরিস্থিতি",
  "scn2.copyFrom": "এর বস্তু দিয়ে শুরু করুন",
  "scn2.copyNone": "কোনো বস্তু নয়",
  "scn2.add": "পরিস্থিতি যোগ করুন",
  "scn2.field": "পরিস্থিতি",
  "scn2.mapLabel": "পরিস্থিতি",
  "scn2.compareIntro":
    "প্রতিটি পরিস্থিতির সংখ্যা, এর বস্তু থেকে হিসাব করা। প্রকল্পের পছন্দ → পরিস্থিতি থেকে পরিস্থিতি তৈরি ও পরিচালনা করুন।",
  "scn2.shownTag": "মানচিত্রে",
  "scn2.vsShown": "{name}-এর তুলনায় {change}",
};
