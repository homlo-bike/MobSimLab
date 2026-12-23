import type { SaveStatusMessages } from "./en";

/** Save symbol messages (bn). */
export const saveStatusBn = {
  "save.savedAt": "{time}-এ সংরক্ষিত",
  "save.notSaved": "সংরক্ষিত হয়নি",
  "save.notSavedYet": "এখনও সংরক্ষিত হয়নি",
  "save.noConnection": "সংযোগ নেই",
  "save.noServer": "সার্ভারের সাথে সংযোগ নেই।",
  "save.deviceOfflineShort": "ডিভাইস অফলাইন",
  "save.deviceOffline": "এই ডিভাইসটি অফলাইন।",
  "save.reconnecting": "আবার সংযোগ হচ্ছে…",
  "save.connected": "সংযুক্ত",
  "save.conflictShort": "সংরক্ষণে দ্বন্দ্ব",
  "save.kept.one": "{count}টি অঙ্কন সংরক্ষিত না হওয়া পর্যন্ত এই ডিভাইসে রাখা আছে।",
  "save.kept.other": "{count}টি অঙ্কন সংরক্ষিত না হওয়া পর্যন্ত এই ডিভাইসে রাখা আছে।",
  "save.notKept.one":
    "{count}টি অঙ্কন এই ডিভাইসে রাখা যায়নি: সংরক্ষিত না হওয়া পর্যন্ত পৃষ্ঠাটি খোলা রাখুন।",
  "save.notKept.other":
    "{count}টি অঙ্কন এই ডিভাইসে রাখা যায়নি: সংরক্ষিত না হওয়া পর্যন্ত পৃষ্ঠাটি খোলা রাখুন।",
  "save.discarded": "বাদ দেওয়া পরিবর্তন (তাঁদেরটা ব্যবহার করুন)",
  "save.bringBack": "ফিরিয়ে আনুন: {drawing} ({time})",
  "save.details": "সংরক্ষণ ও সংযোগ",
  "save.connection": "সংযোগ",
  "save.changes": "পরিবর্তন",
} satisfies SaveStatusMessages;
