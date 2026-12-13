import type { layoutEn } from "./en";

/** ru messages of the reworked project layout; see ./en.ts. */
export const layoutRu: Record<keyof typeof layoutEn, string> = {
  "layout.story": "Режим истории",
  "layout.storyExit": "Выйти из режима истории",
  "layout.street.create": "Создать линию",
  "layout.street.close": "Закрыть линию",
  "layout.rail.split": "Разделить путь",
  "layout.rail.join": "Соединить пути",
  "layout.rail.selectFirst": "Select a track first",
  "layout.rail.hint.split": "Щёлкните выбранный путь там, где его нужно разрезать надвое.",
  "layout.rail.joined": "Пути соединены в путь {a}.",
  "layout.rail.changeoverOnEnd": "Смена системы ставится на конец пути: щёлкните конец пути.",
  "layout.setup.latchHint":
    "Щёлкайте улицы или перекрёстки, чтобы выбрать их; щёлкните ещё раз, чтобы снять выбор.",
  "layout.reg.searchButton": "Найти",
  "layout.reg.searching": "Идёт поиск «{query}»…",
  "layout.acc.osmTitle": "Места из OpenStreetMap",
  "layout.acc.osmHint": "Выберите, какие виды мест считаются возможностями.",
  "layout.acc.pointsTitle": "Ваши точки на карте",
  "layout.acc.pointsHint":
    "Добавьте места, которых нет в данных карты, например поликлинику, школу или крупного работодателя, с указанием, что это.",
  "layout.acc.addPoint": "Добавить точку назначения",
  "layout.acc.placing": "Щёлкните карту там, где находится место (Esc — остановить)",
  "layout.acc.newPoint": "Новая точка назначения",
  "layout.acc.category": "Что это",
  "layout.acc.description": "Описание",
  "layout.acc.savePoint": "Добавить точку",
  "layout.acc.removePoint": "Удалить {name}",
  "layout.acc.cat.health": "Здоровье",
  "layout.acc.cat.education": "Образование",
  "layout.acc.cat.work": "Работа",
  "layout.acc.cat.shopping": "Покупки",
  "layout.acc.cat.leisure": "Досуг",
  "layout.acc.cat.other": "Другое",
};
