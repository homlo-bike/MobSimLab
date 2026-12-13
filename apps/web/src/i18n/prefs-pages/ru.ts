import type { prefsPagesEn } from "./en";

/** ru messages of Project preferences pages; see ./en.ts. */
export const prefsPagesRu: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "Импорт и экспорт",
  "prefs.spareTitle": "Резервные транспортные средства",
  "prefs.spareIntro": "Резервный подвижной состав по видам, как доля парка в пик.",
  "tt.tbl.blocksText":
    "Каждый блок — это день одного транспортного средства, от депо до депо. Парк — одно транспортное средство на блок плюс резерв.",
  "ben.variablesShow": "Переменные",
  "ben.variablesTitle": "Переменные формул",
};
