import type { scenariosUiEn } from "./en";

/** ru messages of project scenarios; see ./en.ts. */
export const scenariosUiRu: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "По умолчанию",
  "scn2.title": "Сценарии",
  "scn2.intro":
    "Каждый сценарий — это этап проекта. Каждый объект относится к одному или нескольким сценариям, отмеченным в его настройках, поэтому ничего не рисуется дважды. Карта, инструменты и таблицы показывают сценарий, выбранный в слоях карты, и новые объекты попадают в него.",
  "scn2.nameOf": "Название: {name}",
  "scn2.up": "Поднять {name}",
  "scn2.down": "Опустить {name}",
  "scn2.archive": "В архив",
  "scn2.unarchive": "Восстановить",
  "scn2.archived": "в архиве",
  "scn2.deleteConfirm": "Удалить {name}? Объекты, относящиеся только к нему, тоже будут удалены.",
  "scn2.deleteYes": "Удалить",
  "scn2.lastOne": "В проекте остаётся хотя бы один сценарий.",
  "scn2.new": "Новый сценарий",
  "scn2.copyFrom": "Начать с объектов сценария",
  "scn2.copyNone": "Без объектов",
  "scn2.add": "Добавить сценарий",
  "scn2.field": "Сценарии",
  "scn2.mapLabel": "Сценарий",
  "scn2.compareIntro":
    "Показатели каждого сценария, рассчитанные по относящимся к нему объектам. Создавайте сценарии и управляйте ими в настройках проекта → Сценарии.",
  "scn2.shownTag": "на карте",
  "scn2.vsShown": "{change} к {name}",
};
