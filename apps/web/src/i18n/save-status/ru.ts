import type { SaveStatusMessages } from "./en";

/** Save symbol messages (ru). */
export const saveStatusRu = {
  "save.savedAt": "Сохранено в {time}",
  "save.notSaved": "Не сохранено",
  "save.notSavedYet": "Ещё не сохранено",
  "save.noConnection": "Нет соединения",
  "save.noServer": "Нет соединения с сервером.",
  "save.deviceOfflineShort": "Устройство офлайн",
  "save.deviceOffline": "Это устройство не в сети.",
  "save.reconnecting": "Переподключение…",
  "save.connected": "Подключено",
  "save.conflictShort": "Конфликт сохранения",
  "save.kept.one": "Чертёж ({count}) хранится на этом устройстве, пока не будет сохранён.",
  "save.kept.other": "Чертежи ({count}) хранятся на этом устройстве, пока не будут сохранены.",
  "save.notKept.one":
    "Чертёж ({count}) не сохранён на этом устройстве: не закрывайте страницу, пока он не будет сохранён.",
  "save.notKept.other":
    "Чертежи ({count}) не сохранены на этом устройстве: не закрывайте страницу, пока они не будут сохранены.",
  "save.discarded": "Отброшенные изменения (Взять их версию)",
  "save.bringBack": "Вернуть: {drawing} ({time})",
  "save.details": "Сохранение и связь",
  "save.connection": "Соединение",
  "save.changes": "Изменения",
} satisfies SaveStatusMessages;
