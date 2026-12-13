import type { prefsPagesEn } from "./en";

/** uk messages of Project preferences pages; see ./en.ts. */
export const prefsPagesUk: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "Імпорт і експорт",
  "prefs.spareTitle": "Резервні транспортні засоби",
  "prefs.spareIntro":
    "Транспортні засоби в резерві понад ті, що працюють у годину пік, як частка від них, для кожного виду транспорту. Парк у розділі Таблиці → Розклади їх враховує.",
  "tt.tbl.blocksText":
    "Кожен блок — це день одного транспортного засобу (одного поїзда на залізниці): виїзд із депо, рейси один за одним зі стоянкою на кожній кінцевій і повернення. Парк — один транспортний засіб на блок плюс резерв, заданий у налаштуваннях проєкту.",
  "ben.variablesShow": "Показати змінні",
  "ben.variablesTitle": "Змінні формул",
};
