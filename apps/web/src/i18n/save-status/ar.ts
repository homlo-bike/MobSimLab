import type { SaveStatusMessages } from "./en";

/** Save symbol messages (ar). */
export const saveStatusAr = {
  "save.savedAt": "حُفظ في {time}",
  "save.notSaved": "لم يُحفظ",
  "save.notSavedYet": "لم يُحفظ بعد",
  "save.noConnection": "لا يوجد اتصال",
  "save.noServer": "لا يوجد اتصال بالخادم.",
  "save.deviceOfflineShort": "الجهاز غير متصل",
  "save.deviceOffline": "هذا الجهاز غير متصل بالشبكة.",
  "save.reconnecting": "جارٍ إعادة الاتصال…",
  "save.connected": "متصل",
  "save.conflictShort": "تعارض في الحفظ",
  "save.kept.one": "يُحتفظ برسم واحد ({count}) على هذا الجهاز حتى يُحفظ.",
  "save.kept.other": "يُحتفظ بالرسومات ({count}) على هذا الجهاز حتى تُحفظ.",
  "save.details": "الحفظ والاتصال",
  "save.connection": "الاتصال",
  "save.changes": "التغييرات",
} satisfies SaveStatusMessages;
