import type { demandSimpleEn } from "./en";

/** am messages of the simplified demand model; see ./en.ts. */
export const demandSimpleAm: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "ማጠቃለያ",
  "dem2.riders": "ተሳፋሪዎች",
  "dem2.people": "ሕዝብ",
  "dem2.jobs": "ሥራዎች",
  "dem2.trips": "በሥራ ቀን ጉዞዎች",
  "dem2.quick": "ፈጣን ግምት",
  "dem2.fromRegions": "{count} ዞኖች የክልሎችዎን ቁጥሮች ይጠቀማሉ።",
  "dzone2.none": "እስካሁን ዞኖች የሉም፦ መስመር ያትሙ።",
  "dem2.quickRun": "ፈጣን ሩጫ",
  "dem2.quickDone": "{when} ፈጣን ሩጫ።",
  "dem2.quickNote": "በ{zones} ትላልቅ ዞኖች ላይ ፈጣን ሩጫ፣ ያለ ግምገማ ጥቅሞች፦ የተሳፋሪዎች ግምታዊ መረጃ። ለፕሮጀክቱ ተሳፋሪዎች ሙሉ ሩጫ ይጠቀሙ።",
  "dem2.quickTag": "፣ ፈጣን ሩጫ",
};
