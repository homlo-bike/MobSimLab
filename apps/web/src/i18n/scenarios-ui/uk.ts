import type { scenariosUiEn } from "./en";

/** uk messages of project scenarios; see ./en.ts. */
export const scenariosUiUk: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Типовий",
  "scn2.title": "Сценарії",
  "scn2.intro":
    "Кожен об'єкт належить до одного чи кількох сценаріїв. Мапа показує сценарій, вибраний у шарах.",
  "scn2.nameOf": "Назва: {name}",
  "scn2.up": "Угору",
  "scn2.down": "Униз",
  "scn2.archive": "В архів",
  "scn2.unarchive": "Відновити",
  "scn2.archived": "В архіві",
  "scn2.deleteConfirm": "Видалити {name}? Об'єкти лише з нього теж буде видалено.",
  "scn2.deleteYes": "Видалити",
  "scn2.lastOne": "Останній сценарій",
  "scn2.new": "Новий сценарій",
  "scn2.copyFrom": "Копіювати об'єкти з",
  "scn2.copyNone": "Немає",
  "scn2.add": "Додати сценарій",
  "scn2.field": "Сценарії",
  "scn2.mapLabel": "Сценарій",
  "scn2.compareIntro": "Показники кожного сценарію. Сценарії налаштовуються в параметрах проєкту.",
  "scn2.shownTag": "На мапі",
  "scn2.vsShown": "{change} до {name}",
  "scn2.runOf": "Запуск від {when}",
  "scn2.runOlder": "Запуск від {when} (не найновіший)",
  "scn2.noRun": "Запусків ще немає",
  "scn2.runStale": "Застарів",
  "scn2.run": "Запустити",
  "scn2.runName": "Запустити {name}",
  "scn2.runNote": "«Запустити» відкриває Sim Lab із цим сценарієм на мапі.",
};
