import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (hi). */
export const consoleHi = {
  "console.tag.log": "लॉग",
  "console.tag.serverLog": "सर्वर",
  "console.tag.webLog": "वेब ऐप",
  "console.resize": "कंसोल की ऊँचाई बदलने के लिए खींचें",
  "settings.consoleLogs": "कंसोल में लॉग दिखाएँ",
  "settings.consoleLogs.about": "किसी समस्या को खोजने के लिए सर्वर और इस वेब ऐप की लॉग पंक्तियाँ",
  "settings.webLogLevel": "वेब ऐप का लॉग स्तर",
  "settings.serverLogLevel.adminOnly":
    "सर्वर अपने लॉग स्तर से पंक्तियाँ लिखता है। केवल व्यवस्थापक इसे बदल सकता है।",
  "console.source.calculations": "गणनाएँ",
  "console.run.capacity": "क्षमता परीक्षण",
  "console.run.sweep": "सेटिंग श्रृंखला",
  "console.run.road": "सड़क सिमुलेशन",
  "console.run.calendar": "कैलेंडर रन",
  "console.run.demand": "माँग मॉडल",
  "console.run.queued": "{job} सर्वर की प्रतीक्षा में है।",
  "console.run.running": "{job} सर्वर पर शुरू हुआ।",
  "console.run.progress": "{job}: {percent}% पूरा।",
  "console.run.ready": "{job} तैयार है।",
  "console.run.cancelled": "{job} रद्द किया गया।",
  "console.run.deleted": "{job} हटाया गया।",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
