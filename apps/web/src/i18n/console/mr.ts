import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (mr). */
export const consoleMr = {
  "console.tag.log": "लॉग",
  "console.tag.serverLog": "सर्व्हर",
  "console.tag.webLog": "वेब ॲप",
  "console.resize": "कन्सोलची उंची बदलण्यासाठी ओढा",
  "settings.consoleLogs": "कन्सोलमध्ये लॉग दाखवा",
  "settings.consoleLogs.about": "एखादी समस्या शोधण्यासाठी सर्व्हर आणि या वेब ॲपच्या लॉग ओळी",
  "settings.webLogLevel": "वेब ॲपचा लॉग स्तर",
  "settings.serverLogLevel.adminOnly": "सर्व्हर आपल्या लॉग स्तरापासून ओळी लिहितो. फक्त प्रशासक तो बदलू शकतो.",
  "console.source.calculations": "गणना",
  "console.run.capacity": "क्षमता चाचणी",
  "console.run.sweep": "सेटिंग मालिका",
  "console.run.road": "रस्ता सिम्युलेशन",
  "console.run.calendar": "कॅलेंडर रन",
  "console.run.demand": "मागणी मॉडेल",
  "console.run.queued": "{job} सर्व्हरची वाट पाहत आहे.",
  "console.run.running": "{job} सर्व्हरवर सुरू झाले.",
  "console.run.progress": "{job}: {percent}% पूर्ण.",
  "console.run.ready": "{job} तयार आहे.",
  "console.run.cancelled": "{job} रद्द केले.",
  "console.run.deleted": "{job} हटवले.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
