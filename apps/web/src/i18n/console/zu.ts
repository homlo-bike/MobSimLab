import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (zu). */
export const consoleZu = {
  "console.tag.log": "Irekhodi",
  "console.tag.serverLog": "Iseva",
  "console.tag.webLog": "Uhlelo lokusebenza lwewebhu",
  "console.resize": "Hudula ukuze ushintshe ubude bekhonsoli",
  "settings.consoleLogs": "Bonisa amarekhodi kukhonsoli",
  "settings.consoleLogs.about": "Imigqa yerekhodi yeseva nalolu hlelo lwewebhu, ukuthola inkinga",
  "settings.webLogLevel": "Izinga lerekhodi lohlelo lwewebhu",
  "settings.serverLogLevel.adminOnly":
    "Iseva ibhala imigqa kusukela ezingeni layo lerekhodi. Umlawuli kuphela ongalishintsha.",
  "console.source.calculations": "Izibalo",
  "console.run.capacity": "Ukuhlolwa komthamo",
  "console.run.sweep": "Uchungechunge lwezilungiselelo",
  "console.run.road": "Ukulingisa umgwaqo",
  "console.run.calendar": "Ukusebenza kwekhalenda",
  "console.run.demand": "Imodeli yesidingo",
  "console.run.queued": "{job} ilinde iseva.",
  "console.run.running": "{job} iqalile kuseva.",
  "console.run.progress": "{job}: {percent}% kuqediwe.",
  "console.run.ready": "{job} isilungile.",
  "console.run.cancelled": "{job} ikhanseliwe.",
  "console.run.deleted": "{job} isusiwe.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
