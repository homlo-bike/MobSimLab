import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (ru). */
export const consoleRu = {
  "console.tag.log": "Журнал",
  "console.tag.serverLog": "Сервер",
  "console.tag.webLog": "Веб-приложение",
  "console.resize": "Перетащите, чтобы изменить высоту консоли",
  "settings.consoleLogs": "Показывать журналы в консоли",
  "settings.consoleLogs.about": "Строки журнала сервера и этого веб-приложения, чтобы найти проблему",
  "settings.webLogLevel": "Уровень журнала веб-приложения",
  "settings.serverLogLevel.adminOnly":
    "Сервер пишет строки начиная со своего уровня журнала. Изменить его может только администратор.",
  "console.source.calculations": "Расчёты",
  "console.run.capacity": "Тест пропускной способности",
  "console.run.sweep": "Серия настроек",
  "console.run.road": "Моделирование дорожного движения",
  "console.run.calendar": "Расчёт по календарю",
  "console.run.demand": "Модель спроса",
  "console.run.queued": "{job}: ожидание сервера.",
  "console.run.running": "{job}: запущено на сервере.",
  "console.run.progress": "{job}: выполнено {percent}%.",
  "console.run.ready": "{job}: готово.",
  "console.run.cancelled": "{job}: отменено.",
  "console.run.deleted": "{job}: удалено.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
