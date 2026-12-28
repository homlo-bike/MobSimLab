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
  "dzone2.none": "Әзірге аймақтар жоқ: желілерді Sim Lab-те іске қосыңыз.",
};
