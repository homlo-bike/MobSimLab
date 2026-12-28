import type { demandSimpleEn } from "./en";

/** uk messages of the simplified demand model; see ./en.ts. */
export const demandSimpleUk: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "Підсумок",
  "dem2.riders": "Пасажири",
  "dem2.people": "Мешканці",
  "dem2.jobs": "Робочі місця",
  "dem2.trips": "Поїздки в будній день",
  "dem2.quick": "Швидка оцінка",
  "dem2.fromRegions": "Зон із вашими даними районів: {count}.",
  "dzone2.none": "Зон поки немає: запустіть лінії в Sim Lab.",
};
