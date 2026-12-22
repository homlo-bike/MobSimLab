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
  "dzone2.none": "Зон ще немає: опублікуйте лінію.",
  "dem2.quickRun": "Швидкий розрахунок",
  "dem2.quickDone": "Швидкий розрахунок від {when}.",
  "dem2.quickNote":
    "Швидкий розрахунок на {zones} більших зонах, без вигод для оцінки: приблизна кількість пасажирів. Для пасажиропотоку проєкту використовуйте повний розрахунок.",
  "dem2.quickTag": ", швидкий розрахунок",
};
