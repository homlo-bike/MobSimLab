import type { SaveStatusMessages } from "./en";

/** Save symbol messages (am). */
export const saveStatusAm = {
  "save.savedAt": "በ{time} ተቀምጧል",
  "save.notSaved": "አልተቀመጠም",
  "save.notSavedYet": "ገና አልተቀመጠም",
  "save.noConnection": "ግንኙነት የለም",
  "save.noServer": "ከአገልጋዩ ጋር ግንኙነት የለም።",
  "save.deviceOfflineShort": "መሣሪያው ከመስመር ውጭ",
  "save.deviceOffline": "ይህ መሣሪያ ከመስመር ውጭ ነው።",
  "save.reconnecting": "እንደገና በመገናኘት ላይ…",
  "save.connected": "ተገናኝቷል",
  "save.conflictShort": "የማስቀመጥ ግጭት",
  "save.kept.one": "{count} ሥዕል እስኪቀመጥ ድረስ በዚህ መሣሪያ ላይ ተይዟል።",
  "save.kept.other": "{count} ሥዕሎች እስኪቀመጡ ድረስ በዚህ መሣሪያ ላይ ተይዘዋል።",
  "save.notKept.one": "{count} ሥዕል በዚህ መሣሪያ ላይ አልተያዘም፤ እስኪቀመጥ ድረስ ይህን ገጽ ክፍት ያድርጉት።",
  "save.notKept.other": "{count} ሥዕሎች በዚህ መሣሪያ ላይ አልተያዙም፤ እስኪቀመጡ ድረስ ይህን ገጽ ክፍት ያድርጉት።",
  "save.discarded": "የተዉዋቸው ለውጦች (የእነሱን ተጠቀም)",
  "save.bringBack": "መልስ፦ {drawing} ({time})",
  "save.details": "ማስቀመጥ እና ግንኙነት",
  "save.connection": "ግንኙነት",
  "save.changes": "ለውጦች",
} satisfies SaveStatusMessages;
