import type { layoutEn } from "./en";

/** uk messages of the reworked project layout; see ./en.ts. */
export const layoutUk: Record<keyof typeof layoutEn, string> = {
  "layout.story": "Режим історії",
  "layout.storyExit": "Вийти з режиму історії",
  "layout.street.create": "Створити лінію",
  "layout.street.close": "Закрити лінію",
  "layout.rail.split": "Розділити колію",
  "layout.rail.join": "З’єднати колії",
  "layout.rail.selectFirst": "Select a track first",
  "layout.rail.hint.split": "Клацніть вибрану колію там, де її треба розрізати навпіл.",
  "layout.rail.joined": "Колії з’єднано в колію {a}.",
  "layout.rail.changeoverOnEnd": "Зміна системи ставиться на кінець колії: клацніть кінець колії.",
  "layout.setup.latchHint":
    "Клацайте вулиці чи перехрестя, щоб вибрати їх; клацніть ще раз, щоб зняти вибір.",
  "layout.reg.searchButton": "Шукати",
  "layout.reg.searching": "Пошук «{query}»…",
  "layout.acc.osmTitle": "Місця з OpenStreetMap",
  "layout.acc.osmHint": "Виберіть, які види місць вважаються можливостями.",
  "layout.acc.pointsTitle": "Ваші точки на карті",
  "layout.acc.pointsHint":
    "Додайте місця, яких немає в даних карти, як-от поліклініку, школу чи великого роботодавця, із зазначенням, що це.",
  "layout.acc.addPoint": "Додати точку призначення",
  "layout.acc.placing": "Клацніть карту там, де розташоване місце (Esc — зупинити)",
  "layout.acc.newPoint": "Нова точка призначення",
  "layout.acc.category": "Що це",
  "layout.acc.description": "Опис",
  "layout.acc.savePoint": "Додати точку",
  "layout.acc.removePoint": "Вилучити {name}",
  "layout.acc.cat.health": "Здоров’я",
  "layout.acc.cat.education": "Освіта",
  "layout.acc.cat.work": "Робота",
  "layout.acc.cat.shopping": "Покупки",
  "layout.acc.cat.leisure": "Дозвілля",
  "layout.acc.cat.other": "Інше",
};
