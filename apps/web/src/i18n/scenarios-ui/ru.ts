import type { scenariosUiEn } from "./en";

/** ru messages of project scenarios; see ./en.ts. */
export const scenariosUiRu: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "По умолчанию",
  "scn2.title": "Сценарии",
  "scn2.intro":
    "Каждый объект входит в один или несколько сценариев. Карта показывает сценарий, выбранный в слоях.",
  "scn2.nameOf": "Название: {name}",
  "scn2.up": "Вверх",
  "scn2.down": "Вниз",
  "scn2.archive": "В архив",
  "scn2.unarchive": "Восстановить",
  "scn2.archived": "В архиве",
  "scn2.deleteConfirm": "Удалить {name}? Объекты только из него тоже будут удалены.",
  "scn2.deleteYes": "Удалить",
  "scn2.lastOne": "Последний сценарий",
  "scn2.new": "Новый сценарий",
  "scn2.copyFrom": "Копировать объекты из",
  "scn2.copyNone": "Нет",
  "scn2.add": "Добавить сценарий",
  "scn2.field": "Сценарии",
  "scn2.mapLabel": "Сценарий",
  "scn2.compareIntro": "Показатели каждого сценария. Сценарии настраиваются в параметрах проекта.",
  "scn2.shownTag": "На карте",
  "scn2.vsShown": "{change} к {name}",
  "scn2.runOf": "Запуск от {when}",
  "scn2.runOlder": "Запуск от {when} (не самый новый)",
  "scn2.noRun": "Запусков пока нет",
  "scn2.runStale": "Устарел",
  "scn2.run": "Запустить",
  "scn2.runName": "Запустить {name}",
  "scn2.runNote": "«Запустить» открывает Sim Lab с этим сценарием на карте.",
};
