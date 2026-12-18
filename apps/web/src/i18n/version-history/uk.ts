import type { VersionHistoryMessages } from "./en";

/** Version history messages (uk). */
export const versionHistoryUk = {
  "history.title": "Історія версій",
  "history.kept":
    "Кожне збереження зберігається: усі за останні 24 години, потім по одному на годину протягом тижня, потім по одному на день протягом 90 днів.",
  "history.part": "Частина",
  "history.version": "Версія {n}",
  "history.current": "Поточна",
  "history.agent": "{name} (агент)",
  "history.stations": "Станції: {n}",
  "history.tracks": "Колії: {n}",
  "history.km": "Км колії: {n}",
  "history.lines": "Лінії: {n}",
  "history.restoredFrom": "Відновлено з версії {n}",
  "history.preview": "Показати на мапі",
  "history.restore": "Відновити",
  "history.restored": "Версію {n} відновлено як версію {m}.",
  "history.clash": "Хтось щойно зберіг цю частину. Спробуйте ще раз.",
  "history.unsaved": "Ваші останні зміни ще зберігаються. Спробуйте за мить.",
  "history.empty": "Версій поки немає.",
  "history.more": "Показати старіші версії",
  "history.previewing": "Версію {n} від {when} показано на мапі фіолетовим. Проєкт не змінюється.",
  "history.back": "Назад до історії",
  "history.closePreview": "Закрити перегляд",
  "history.bigRemoval":
    "Ця зміна видаляє {removed} з {total} станцій, колій і стрілок залізниці. Її не буде збережено, доки ви не виберете.",
  "history.saveAnyway": "Усе одно зберегти",
  "history.deleteOlder": "Видалити старі версії",
  "history.deleteOlderAsk": "Видалити всі версії, крім поточної? Цю дію не можна скасувати.",
  "history.deletedOlder": "Видалено старих версій: {n}.",
} satisfies VersionHistoryMessages;
