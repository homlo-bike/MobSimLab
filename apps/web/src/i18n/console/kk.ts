import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (kk). */
export const consoleKk = {
  "console.tag.log": "Журнал",
  "console.tag.serverLog": "Сервер",
  "console.tag.webLog": "Веб-қолданба",
  "console.resize": "Консоль биіктігін өзгерту үшін сүйреңіз",
  "settings.consoleLogs": "Журналдарды консольде көрсету",
  "settings.consoleLogs.about": "Мәселені табу үшін сервер мен осы веб-қолданбаның журнал жолдары",
  "settings.webLogLevel": "Веб-қолданбаның журнал деңгейі",
  "settings.serverLogLevel.adminOnly":
    "Сервер жолдарды өз журнал деңгейінен бастап жазады. Оны тек әкімші өзгерте алады.",
  "console.source.calculations": "Есептеулер",
  "console.run.capacity": "Өткізу қабілеті сынағы",
  "console.run.sweep": "Баптаулар сериясы",
  "console.run.road": "Жол модельдеуі",
  "console.run.calendar": "Күнтізбе бойынша іске қосу",
  "console.run.demand": "Сұраныс моделі",
  "console.run.queued": "{job}: сервер күтілуде.",
  "console.run.running": "{job}: серверде басталды.",
  "console.run.progress": "{job}: {percent}% орындалды.",
  "console.run.ready": "{job}: дайын.",
  "console.run.cancelled": "{job}: тоқтатылды.",
  "console.run.deleted": "{job}: жойылды.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
