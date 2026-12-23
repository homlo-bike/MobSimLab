import type { SaveStatusMessages } from "./en";

/** Save symbol messages (uk). */
export const saveStatusUk = {
  "save.savedAt": "Збережено о {time}",
  "save.notSaved": "Не збережено",
  "save.notSavedYet": "Ще не збережено",
  "save.noConnection": "Немає з'єднання",
  "save.noServer": "Немає з'єднання із сервером.",
  "save.deviceOfflineShort": "Пристрій офлайн",
  "save.deviceOffline": "Цей пристрій не в мережі.",
  "save.reconnecting": "Повторне підключення…",
  "save.connected": "Підключено",
  "save.conflictShort": "Конфлікт збереження",
  "save.kept.one": "Креслення ({count}) зберігається на цьому пристрої, доки його не буде збережено.",
  "save.kept.other": "Креслення ({count}) зберігаються на цьому пристрої, доки їх не буде збережено.",
  "save.notKept.one":
    "Креслення ({count}) не збережено на цьому пристрої: не закривайте сторінку, доки його не буде збережено.",
  "save.notKept.other":
    "Креслення ({count}) не збережено на цьому пристрої: не закривайте сторінку, доки їх не буде збережено.",
  "save.discarded": "Відкинуті зміни (Взяти їхню)",
  "save.bringBack": "Повернути: {drawing} ({time})",
  "save.details": "Збереження і зв'язок",
  "save.connection": "З'єднання",
  "save.changes": "Зміни",
} satisfies SaveStatusMessages;
