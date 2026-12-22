import type { demandSimpleEn } from "./en";

/** kk messages of the simplified demand model; see ./en.ts. */
export const demandSimpleKk: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "Қорытынды",
  "dem2.riders": "Жолаушылар",
  "dem2.people": "Тұрғындар",
  "dem2.jobs": "Жұмыс орындары",
  "dem2.trips": "Жұмыс күнгі сапарлар",
  "dem2.quick": "Жылдам бағалау",
  "dem2.fromRegions": "Аймақтарыңыздың деректерін қолданатын аймақтар: {count}.",
  "dzone2.none": "Әзірге аймақтар жоқ: желіні жариялаңыз.",
  "dem2.quickRun": "Жылдам іске қосу",
  "dem2.quickDone": "{when} жылдам іске қосылды.",
  "dem2.quickNote":
    "{zones} үлкенірек аймақта жылдам іске қосу, бағалау пайдасынсыз: жолаушылардың шамамен саны. Жобаның жолаушылары үшін толық іске қосуды пайдаланыңыз.",
  "dem2.quickTag": ", жылдам іске қосу",
};
