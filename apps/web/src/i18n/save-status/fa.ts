import type { SaveStatusMessages } from "./en";

/** Save symbol messages (fa). */
export const saveStatusFa = {
  "save.savedAt": "ذخیره‌شده در {time}",
  "save.notSaved": "ذخیره نشد",
  "save.notSavedYet": "هنوز ذخیره نشده",
  "save.noConnection": "بدون اتصال",
  "save.noServer": "اتصال به سرور برقرار نیست.",
  "save.deviceOfflineShort": "دستگاه آفلاین",
  "save.deviceOffline": "این دستگاه آفلاین است.",
  "save.reconnecting": "در حال اتصال دوباره…",
  "save.connected": "متصل",
  "save.conflictShort": "تداخل در ذخیره",
  "save.kept.one": "{count} نقشه تا ذخیره شدن روی این دستگاه نگه داشته می‌شود.",
  "save.kept.other": "{count} نقشه تا ذخیره شدن روی این دستگاه نگه داشته می‌شوند.",
  "save.notKept.one":
    "{count} نقشه روی این دستگاه نگه داشته نمی‌شود: تا ذخیره شدن این صفحه را باز نگه دارید.",
  "save.notKept.other":
    "{count} نقشه روی این دستگاه نگه داشته نمی‌شوند: تا ذخیره شدن این صفحه را باز نگه دارید.",
  "save.discarded": "تغییرات کنارگذاشته‌شده (گرفتن نسخهٔ آن‌ها)",
  "save.bringBack": "بازگرداندن: {drawing} ({time})",
  "save.details": "ذخیره و اتصال",
  "save.connection": "اتصال",
  "save.changes": "تغییرات",
} satisfies SaveStatusMessages;
