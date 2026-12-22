import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (bn). */
export const dataLimitsBn = {
  "dl.tab": "ডেটার সীমা",
  "dl.intro":
    "একটি প্রকল্প এলাকা, তার মানচিত্র ডেটা ও আপলোড করা ফাইল সর্বোচ্চ কত বড় হতে পারে; পরিবর্তন সঙ্গে সঙ্গে, পুনরায় চালু না করেই, কার্যকর হয়। যে সীমাগুলো সার্ভারকেই রক্ষা করে, যেমন মেমরি ও টাইমআউট, সেগুলো সার্ভারের সেটিংসে থাকে।",
  "dl.osmMaxAreaKm2": "OSM আমদানি এলাকা",
  "dl.osmPbfMaxMb": "OSM ফাইলের আকার",
  "dl.areaMaxMb": "প্রকল্প এলাকার ডেটা",
  "dl.demMaxAreaKm2": "উচ্চতা আমদানি এলাকা",
  "dl.demUploadMaxMb": "উচ্চতা ফাইলের আকার",
  "dl.populationMaxAreaKm2": "জনসংখ্যা আমদানি এলাকা",
  "dl.populationUploadMb": "জনসংখ্যা ফাইলের আকার",
  "dl.mslabMaxMb": "প্রকল্প ফাইলের আকার",
  "dl.unitKm2": "বর্গ কিমি",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "কার্যকর: {value} {unit}, এখানে নির্ধারিত।",
  "dl.inForceDefault": "কার্যকর: {value} {unit}, সার্ভারের ডিফল্ট।",
  "dl.serverDefault": "সার্ভারের ডিফল্ট: {value} ({env})।",
  "dl.range": "অনুমোদিত: {min} থেকে {max}।",
  "dl.emptyHint":
    "সার্ভারের ডিফল্ট ব্যবহার করতে ঘর খালি রাখুন। পূর্ণ বিবরণে গোটা একটি দেশের জন্য কয়েক দশ গিগাবাইট লাগে: করিডোরগুলো “শুধু প্রধান সড়ক ও রেলপথ” হিসেবে আঁকুন।",
} satisfies DataLimitsMessages;
