import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (pl). */
export const consolePl = {
  "console.tag.log": "Log",
  "console.tag.serverLog": "Serwer",
  "console.tag.webLog": "Aplikacja webowa",
  "console.resize": "Przeciągnij, aby zmienić wysokość konsoli",
  "settings.consoleLogs": "Pokazuj logi w konsoli",
  "settings.consoleLogs.about": "Wiersze logu serwera i tej aplikacji, do szukania problemu",
  "settings.webLogLevel": "Poziom logowania aplikacji webowej",
  "settings.serverLogLevel.adminOnly":
    "Serwer zapisuje wiersze od swojego poziomu logowania. Zmienić go może tylko administrator.",
  "console.source.calculations": "Obliczenia",
  "console.run.capacity": "Test przepustowości",
  "console.run.sweep": "Seria ustawień",
  "console.run.road": "Symulacja drogowa",
  "console.run.calendar": "Przebieg kalendarza",
  "console.run.demand": "Model popytu",
  "console.run.queued": "{job} czeka na serwer.",
  "console.run.running": "{job} rozpoczął się na serwerze.",
  "console.run.progress": "{job}: {percent}% gotowe.",
  "console.run.ready": "{job} jest gotowy.",
  "console.run.cancelled": "{job} został anulowany.",
  "console.run.deleted": "{job} został usunięty.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
