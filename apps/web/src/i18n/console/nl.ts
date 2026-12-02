import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (nl). */
export const consoleNl = {
  "console.tag.log": "Log",
  "console.tag.serverLog": "Server",
  "console.tag.webLog": "Webapp",
  "console.resize": "Sleep om de hoogte van de console te wijzigen",
  "settings.consoleLogs": "Logs in de console tonen",
  "settings.consoleLogs.about": "Logregels van de server en van deze webapp, om een probleem op te sporen",
  "settings.webLogLevel": "Logniveau van de webapp",
  "settings.serverLogLevel.adminOnly":
    "De server schrijft regels vanaf zijn logniveau. Alleen een beheerder kan het wijzigen.",
  "console.source.calculations": "Berekeningen",
  "console.run.capacity": "Capaciteitstest",
  "console.run.sweep": "Instellingenreeks",
  "console.run.road": "Wegsimulatie",
  "console.run.calendar": "Kalenderrun",
  "console.run.demand": "Vraagmodel",
  "console.run.queued": "{job} wacht op de server.",
  "console.run.running": "{job} is op de server gestart.",
  "console.run.progress": "{job}: {percent}% klaar.",
  "console.run.ready": "{job} is klaar.",
  "console.run.cancelled": "{job} is geannuleerd.",
  "console.run.deleted": "{job} is verwijderd.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
