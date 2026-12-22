import type { demandSimpleEn } from "./en";

/** ru messages of the simplified demand model; see ./en.ts. */
export const demandSimpleRu: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "Сводка",
  "dem2.riders": "Пассажиры",
  "dem2.people": "Жители",
  "dem2.jobs": "Рабочие места",
  "dem2.trips": "Поездки в будний день",
  "dem2.quick": "Быстрая оценка",
  "dem2.fromRegions": "Зон с вашими данными по районам: {count}.",
  "dzone2.none": "Зон пока нет: опубликуйте линию.",
  "dem2.quickRun": "Быстрый расчёт",
  "dem2.quickDone": "Быстрый расчёт от {when}.",
  "dem2.quickNote":
    "Быстрый расчёт на {zones} более крупных зонах, без выгод для оценки: примерное число пассажиров. Для пассажиропотока проекта используйте полный расчёт.",
  "dem2.quickTag": ", быстрый расчёт",
};
