import type { FitMessages } from "./en";

/** Fit report messages (bn). */
export const fitBn = {
  "tnav.demand.fit": "মডেলের মিল",
  "fit.title": "মডেলের মিল",
  "fit.intro":
    "পূর্ণ সিমুলেশনের কর্মদিবসের ওঠা যাত্রীদের পর্যবেক্ষিত সংখ্যার সঙ্গে তুলনা করে। ৫-এর কম GEH ভালো মিল; এর জন্য দৈনিক সংখ্যা {hours} ঘণ্টায় ভাগ করা হয়, কারণ GEH ঘণ্টাভিত্তিক প্রবাহের জন্য।",
  "fit.noRun": "তুলনা করতে Sim Lab-এ যাত্রীসংখ্যা সহ একটি পূর্ণ সিমুলেশন চালান।",
  "fit.nothing": "এখনও কিছু পর্যবেক্ষিত নেই। পর্যবেক্ষিত গণনা আপলোড করুন বা নিচে প্রতিটি স্টপের ওঠা লিখুন।",
  "fit.counts": "পর্যবেক্ষিত গণনা",
  "fit.stations": "লেখা ওঠা",
  "fit.col.set": "পর্যবেক্ষণ",
  "fit.col.compared": "তুলনা হয়েছে",
  "fit.col.geh": "GEH ৫-এর কম",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{total}-এর মধ্যে {matched}",
  "fit.col.item": "লাইন বা স্টপ",
  "fit.col.observed": "পর্যবেক্ষিত",
  "fit.col.modelled": "মডেল",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "লাইন",
  "fit.kind.stop": "স্টপ",
  "fit.notInRun": "রানে নেই",
  "fit.rows": "প্রতিটি গণনা ({n})",
  "fit.rowsTyped": "প্রতিটি স্টপ ({n})",
  "fit.shares": "মাধ্যমের অংশ",
  "fit.col.mode": "মাধ্যম",
  "fit.mode.transit": "গণপরিবহন",
  "fit.mode.car": "গাড়ি",
  "fit.mode.walk": "হাঁটা",
  "fit.mode.cycle": "সাইকেল",
  "fit.carKm": "গড় গাড়ি যাত্রা",
  "fit.upload": "গণনা আপলোড CSV",
  "fit.uploadHelp":
    "কলাম kind (line বা stop), id (আইডি বা নাম) এবং কর্মদিবসের ওঠা। এটি আগে সংরক্ষিত গণনার জায়গা নেয়, আর Sim Lab-এর রান এগুলোতে ক্যালিব্রেট হয়।",
  "fit.remove": "গণনা সরান",
} satisfies FitMessages;
