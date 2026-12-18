import type { VersionHistoryMessages } from "./en";

/** Version history messages (ru). */
export const versionHistoryRu = {
  "history.title": "История версий",
  "history.kept":
    "Каждое сохранение хранится: все за последние 24 часа, затем по одному в час в течение недели, затем по одному в день в течение 90 дней.",
  "history.part": "Часть",
  "history.version": "Версия {n}",
  "history.current": "Текущая",
  "history.agent": "{name} (агент)",
  "history.stations": "Станции: {n}",
  "history.tracks": "Пути: {n}",
  "history.km": "Км пути: {n}",
  "history.lines": "Линии: {n}",
  "history.restoredFrom": "Восстановлена из версии {n}",
  "history.preview": "Показать на карте",
  "history.restore": "Восстановить",
  "history.restored": "Версия {n} восстановлена как версия {m}.",
  "history.clash": "Кто-то только что сохранил эту часть. Попробуйте ещё раз.",
  "history.unsaved": "Ваши последние изменения ещё сохраняются. Попробуйте через минуту.",
  "history.empty": "Версий пока нет.",
  "history.more": "Показать более старые версии",
  "history.previewing": "Версия {n} от {when} показана на карте фиолетовым. Проект не меняется.",
  "history.back": "Назад к истории",
  "history.closePreview": "Закрыть просмотр",
  "history.bigRemoval":
    "Это изменение удаляет {removed} из {total} станций, путей и стрелок железной дороги. Оно не сохранится, пока вы не выберете.",
  "history.saveAnyway": "Всё равно сохранить",
  "history.deleteOlder": "Удалить старые версии",
  "history.deleteOlderAsk": "Удалить все версии, кроме текущей? Это нельзя отменить.",
  "history.deletedOlder": "Удалено старых версий: {n}.",
} satisfies VersionHistoryMessages;
