import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (am). */
export const consoleAm = {
  "console.tag.log": "ምዝግብ",
  "console.tag.serverLog": "አገልጋይ",
  "console.tag.webLog": "የድር መተግበሪያ",
  "console.resize": "የኮንሶሉን ቁመት ለመቀየር ይጎትቱ",
  "settings.consoleLogs": "ምዝግቦችን በኮንሶሉ ውስጥ አሳይ",
  "settings.consoleLogs.about": "ችግርን ለመፈለግ የአገልጋዩና የዚህ ድር መተግበሪያ የምዝግብ መስመሮች",
  "settings.webLogLevel": "የድር መተግበሪያ ምዝግብ ደረጃ",
  "settings.serverLogLevel.adminOnly": "አገልጋዩ ከምዝግብ ደረጃው ጀምሮ መስመሮችን ይጽፋል። ሊቀይረው የሚችለው አስተዳዳሪ ብቻ ነው።",
  "console.source.calculations": "ስሌቶች",
  "console.run.capacity": "የአቅም ሙከራ",
  "console.run.sweep": "የቅንብሮች ተከታታይ",
  "console.run.road": "የመንገድ ማስመሰል",
  "console.run.calendar": "የቀን መቁጠሪያ ሩጫ",
  "console.run.demand": "የፍላጎት ሞዴል",
  "console.run.queued": "{job} አገልጋዩን እየጠበቀ ነው።",
  "console.run.running": "{job} በአገልጋዩ ላይ ተጀምሯል።",
  "console.run.progress": "{job}: {percent}% ተጠናቋል።",
  "console.run.ready": "{job} ዝግጁ ነው።",
  "console.run.cancelled": "{job} ተሰርዟል።",
  "console.run.deleted": "{job} ተወግዷል።",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
