import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (uk). */
export const consoleUk = {
  "console.tag.log": "Журнал",
  "console.tag.serverLog": "Сервер",
  "console.tag.webLog": "Вебзастосунок",
  "console.resize": "Перетягніть, щоб змінити висоту консолі",
  "settings.consoleLogs": "Показувати журнали в консолі",
  "settings.consoleLogs.about": "Рядки журналу сервера й цього вебзастосунку, щоб знайти проблему",
  "settings.webLogLevel": "Рівень журналу вебзастосунку",
  "settings.serverLogLevel.adminOnly":
    "Сервер пише рядки від свого рівня журналу. Змінити його може лише адміністратор.",
  "console.source.calculations": "Розрахунки",
  "console.run.capacity": "Тест пропускної здатності",
  "console.run.sweep": "Серія налаштувань",
  "console.run.road": "Моделювання дорожнього руху",
  "console.run.calendar": "Розрахунок за календарем",
  "console.run.demand": "Модель попиту",
  "console.run.queued": "{job}: очікування сервера.",
  "console.run.running": "{job}: запущено на сервері.",
  "console.run.progress": "{job}: виконано {percent}%.",
  "console.run.ready": "{job}: готово.",
  "console.run.cancelled": "{job}: скасовано.",
  "console.run.deleted": "{job}: видалено.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
