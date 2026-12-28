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
  "dzone2.none": "እስካሁን ዞኖች የሉም፦ መስመሮቹን በSim Lab ያሂዱ።",
};
