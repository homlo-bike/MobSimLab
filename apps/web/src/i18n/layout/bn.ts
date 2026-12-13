import type { layoutEn } from "./en";

/** bn messages of the reworked project layout; see ./en.ts. */
export const layoutBn: Record<keyof typeof layoutEn, string> = {
  "layout.story": "গল্প মোড",
  "layout.storyExit": "গল্প মোড থেকে বেরোন",
  "layout.street.create": "লাইন তৈরি করুন",
  "layout.street.close": "লাইন বন্ধ করুন",
  "layout.rail.split": "ট্র্যাক ভাগ করুন",
  "layout.rail.join": "ট্র্যাক জুড়ুন",
  "layout.rail.selectFirst": "Select a track first",
  "layout.rail.hint.split": "নির্বাচিত ট্র্যাকে যেখানে দুই ভাগ করতে হবে সেখানে ক্লিক করুন।",
  "layout.rail.joined": "ট্র্যাকগুলো জুড়ে ট্র্যাক {a} করা হয়েছে।",
  "layout.rail.changeoverOnEnd":
    "সিস্টেম পরিবর্তন ট্র্যাকের প্রান্তে থাকে: কোনো ট্র্যাকের প্রান্তে ক্লিক করুন।",
  "layout.setup.latchHint": "রাস্তা বা মোড় নির্বাচন করতে সেগুলোতে ক্লিক করুন; সরাতে আবার ক্লিক করুন।",
  "layout.reg.searchButton": "খুঁজুন",
  "layout.reg.searching": "“{query}” খোঁজা হচ্ছে…",
  "layout.acc.osmTitle": "OpenStreetMap থেকে স্থান",
  "layout.acc.osmHint": "কোন ধরনের স্থান সুযোগ হিসেবে গণ্য হবে তা বেছে নিন।",
  "layout.acc.pointsTitle": "মানচিত্রে আপনার বিন্দু",
  "layout.acc.pointsHint":
    "মানচিত্রের ডেটায় নেই এমন স্থান যোগ করুন, যেমন ক্লিনিক, স্কুল বা বড় নিয়োগকর্তা, তাদের ধরনসহ।",
  "layout.acc.addPoint": "গন্তব্য বিন্দু যোগ করুন",
  "layout.acc.placing": "স্থানটি যেখানে সেখানে মানচিত্রে ক্লিক করুন (থামাতে Esc)",
  "layout.acc.newPoint": "নতুন গন্তব্য বিন্দু",
  "layout.acc.category": "ধরন",
  "layout.acc.description": "বিবরণ",
  "layout.acc.savePoint": "বিন্দু যোগ করুন",
  "layout.acc.removePoint": "{name} সরান",
  "layout.acc.cat.health": "স্বাস্থ্য",
  "layout.acc.cat.education": "শিক্ষা",
  "layout.acc.cat.work": "কাজ",
  "layout.acc.cat.shopping": "কেনাকাটা",
  "layout.acc.cat.leisure": "অবসর",
  "layout.acc.cat.other": "অন্যান্য",
};
