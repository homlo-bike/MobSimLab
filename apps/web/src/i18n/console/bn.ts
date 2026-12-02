import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (bn). */
export const consoleBn = {
  "console.tag.log": "লগ",
  "console.tag.serverLog": "সার্ভার",
  "console.tag.webLog": "ওয়েব অ্যাপ",
  "console.resize": "কনসোলের উচ্চতা বদলাতে টানুন",
  "settings.consoleLogs": "কনসোলে লগ দেখান",
  "settings.consoleLogs.about": "কোনো সমস্যা খুঁজতে সার্ভার ও এই ওয়েব অ্যাপের লগ লাইন",
  "settings.webLogLevel": "ওয়েব অ্যাপের লগ স্তর",
  "settings.serverLogLevel.adminOnly":
    "সার্ভার তার লগ স্তর থেকে লাইন লেখে। কেবল একজন প্রশাসক এটি বদলাতে পারেন।",
  "console.source.calculations": "গণনা",
  "console.run.capacity": "ধারণক্ষমতা পরীক্ষা",
  "console.run.sweep": "সেটিং সিরিজ",
  "console.run.road": "সড়ক সিমুলেশন",
  "console.run.calendar": "ক্যালেন্ডার রান",
  "console.run.demand": "চাহিদা মডেল",
  "console.run.queued": "{job} সার্ভারের অপেক্ষায়।",
  "console.run.running": "{job} সার্ভারে শুরু হয়েছে।",
  "console.run.progress": "{job}: {percent}% সম্পন্ন।",
  "console.run.ready": "{job} প্রস্তুত।",
  "console.run.cancelled": "{job} বাতিল হয়েছে।",
  "console.run.deleted": "{job} মুছে ফেলা হয়েছে।",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
