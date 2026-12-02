import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (sw). */
export const consoleSw = {
  "console.tag.log": "Kumbukumbu",
  "console.tag.serverLog": "Seva",
  "console.tag.webLog": "Programu ya wavuti",
  "console.resize": "Buruta kubadilisha urefu wa koni",
  "settings.consoleLogs": "Onyesha kumbukumbu kwenye koni",
  "settings.consoleLogs.about": "Mistari ya kumbukumbu ya seva na ya programu hii ya wavuti, kutafuta tatizo",
  "settings.webLogLevel": "Kiwango cha kumbukumbu cha programu ya wavuti",
  "settings.serverLogLevel.adminOnly":
    "Seva huandika mistari kuanzia kiwango chake cha kumbukumbu. Ni msimamizi tu anayeweza kukibadilisha.",
  "console.source.calculations": "Hesabu",
  "console.run.capacity": "Jaribio la uwezo",
  "console.run.sweep": "Mfululizo wa mipangilio",
  "console.run.road": "Uigaji wa barabara",
  "console.run.calendar": "Uendeshaji wa kalenda",
  "console.run.demand": "Muundo wa mahitaji",
  "console.run.queued": "{job} inasubiri seva.",
  "console.run.running": "{job} imeanza kwenye seva.",
  "console.run.progress": "{job}: {percent}% imekamilika.",
  "console.run.ready": "{job} iko tayari.",
  "console.run.cancelled": "{job} imeghairiwa.",
  "console.run.deleted": "{job} imefutwa.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
