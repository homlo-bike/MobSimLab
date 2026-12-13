import type { scenariosUiEn } from "./en";

/** uk messages of project scenarios; see ./en.ts. */
export const scenariosUiUk: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Типовий",
  "scn2.title": "Сценарії",
  "scn2.intro":
    "Кожен сценарій — це етап проєкту. Кожен об'єкт належить до одного чи кількох сценаріїв, позначених у його налаштуваннях, тож нічого не малюється двічі. Карта, інструменти й таблиці показують сценарій, вибраний у шарах карти, і нові об'єкти потрапляють до нього.",
  "scn2.nameOf": "Назва: {name}",
  "scn2.up": "Підняти {name}",
  "scn2.down": "Опустити {name}",
  "scn2.archive": "В архів",
  "scn2.unarchive": "Відновити",
  "scn2.archived": "в архіві",
  "scn2.deleteConfirm": "Видалити {name}? Об'єкти, що належать лише до нього, теж буде видалено.",
  "scn2.deleteYes": "Видалити",
  "scn2.lastOne": "У проєкті лишається щонайменше один сценарій.",
  "scn2.new": "Новий сценарій",
  "scn2.copyFrom": "Почати з об'єктів сценарію",
  "scn2.copyNone": "Без об'єктів",
  "scn2.add": "Додати сценарій",
  "scn2.field": "Сценарії",
  "scn2.mapLabel": "Сценарій",
  "scn2.compareIntro":
    "Показники кожного сценарію, обчислені з об'єктів, що до нього належать. Створюйте сценарії й керуйте ними в налаштуваннях проєкту → Сценарії.",
  "scn2.shownTag": "на карті",
  "scn2.vsShown": "{change} до {name}",
};
