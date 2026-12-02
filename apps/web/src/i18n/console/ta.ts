import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (ta). */
export const consoleTa = {
  "console.tag.log": "பதிவு",
  "console.tag.serverLog": "சேவையகம்",
  "console.tag.webLog": "வலை செயலி",
  "console.resize": "பணியகத்தின் உயரத்தை மாற்ற இழுக்கவும்",
  "settings.consoleLogs": "பணியகத்தில் பதிவுகளைக் காட்டு",
  "settings.consoleLogs.about": "சிக்கலைக் கண்டறிய சேவையகம் மற்றும் இந்த வலை செயலியின் பதிவு வரிகள்",
  "settings.webLogLevel": "வலை செயலியின் பதிவு நிலை",
  "settings.serverLogLevel.adminOnly":
    "சேவையகம் அதன் பதிவு நிலையிலிருந்து வரிகளை எழுதுகிறது. நிர்வாகி மட்டுமே அதை மாற்ற முடியும்.",
  "console.source.calculations": "கணக்கீடுகள்",
  "console.run.capacity": "கொள்ளளவு சோதனை",
  "console.run.sweep": "அமைப்புத் தொடர்",
  "console.run.road": "சாலை உருவகப்படுத்தல்",
  "console.run.calendar": "நாட்காட்டி ஓட்டம்",
  "console.run.demand": "தேவை மாதிரி",
  "console.run.queued": "{job} சேவையகத்திற்காகக் காத்திருக்கிறது.",
  "console.run.running": "{job} சேவையகத்தில் தொடங்கியது.",
  "console.run.progress": "{job}: {percent}% முடிந்தது.",
  "console.run.ready": "{job} தயார்.",
  "console.run.cancelled": "{job} ரத்து செய்யப்பட்டது.",
  "console.run.deleted": "{job} நீக்கப்பட்டது.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
