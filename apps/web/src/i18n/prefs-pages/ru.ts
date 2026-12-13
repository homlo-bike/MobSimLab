import type { prefsPagesEn } from "./en";

/** ru messages of Project preferences pages; see ./en.ts. */
export const prefsPagesRu: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "Импорт и экспорт",
  "prefs.spareTitle": "Резервные транспортные средства",
  "prefs.spareIntro":
    "Транспортные средства в резерве сверх работающих в час пик, как доля от них, для каждого вида транспорта. Парк в разделе Таблицы → Расписания их учитывает.",
  "tt.tbl.blocksText":
    "Каждый блок — это день одного транспортного средства (одного поезда на железной дороге): выход из депо, рейсы один за другим со стоянкой на каждой конечной и возврат. Парк — одно транспортное средство на блок плюс резерв, заданный в настройках проекта.",
  "ben.variablesShow": "Показать переменные",
  "ben.variablesTitle": "Переменные формул",
};
