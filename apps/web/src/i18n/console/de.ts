import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (de). */
export const consoleDe = {
  "console.tag.log": "Log",
  "console.tag.serverLog": "Server",
  "console.tag.webLog": "Web-App",
  "console.resize": "Ziehen, um die Höhe der Konsole zu ändern",
  "settings.consoleLogs": "Logs in der Konsole zeigen",
  "settings.consoleLogs.about": "Log-Zeilen des Servers und dieser Web-App, um ein Problem zu finden",
  "settings.webLogLevel": "Log-Level der Web-App",
  "settings.serverLogLevel.adminOnly":
    "Der Server schreibt Zeilen ab seinem Log-Level. Nur eine Administratorin oder ein Administrator kann ihn ändern.",
  "console.source.calculations": "Berechnungen",
  "console.run.capacity": "Kapazitätstest",
  "console.run.sweep": "Einstellungsreihe",
  "console.run.road": "Straßensimulation",
  "console.run.calendar": "Kalenderlauf",
  "console.run.demand": "Nachfragemodell",
  "console.run.queued": "{job} wartet auf den Server.",
  "console.run.running": "{job} hat auf dem Server begonnen.",
  "console.run.progress": "{job}: {percent} % erledigt.",
  "console.run.ready": "{job} ist fertig.",
  "console.run.cancelled": "{job} wurde abgebrochen.",
  "console.run.deleted": "{job} wurde gelöscht.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
