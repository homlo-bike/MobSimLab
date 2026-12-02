import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (it). */
export const consoleIt = {
  "console.tag.log": "Log",
  "console.tag.serverLog": "Server",
  "console.tag.webLog": "App web",
  "console.resize": "Trascina per cambiare l’altezza della console",
  "settings.consoleLogs": "Mostra i log nella console",
  "settings.consoleLogs.about": "Righe di log del server e di questa app web, per trovare un problema",
  "settings.webLogLevel": "Livello di log dell’app web",
  "settings.serverLogLevel.adminOnly":
    "Il server scrive le righe dal suo livello di log in su. Solo un amministratore può cambiarlo.",
  "console.source.calculations": "Calcoli",
  "console.run.capacity": "Test di capacità",
  "console.run.sweep": "Serie di impostazioni",
  "console.run.road": "Simulazione stradale",
  "console.run.calendar": "Esecuzione del calendario",
  "console.run.demand": "Modello di domanda",
  "console.run.queued": "{job} è in attesa del server.",
  "console.run.running": "{job} è iniziato sul server.",
  "console.run.progress": "{job}: {percent}% completato.",
  "console.run.ready": "{job} è pronto.",
  "console.run.cancelled": "{job} è stato annullato.",
  "console.run.deleted": "{job} è stato eliminato.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
