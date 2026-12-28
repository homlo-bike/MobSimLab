import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (ru). */
export const resultsRu = {
  "results.saved": "Сохранено в проекте.",
  "results.savedAt": "Сохранено в проекте, рассчитано {when}.",
  "results.stale": "Устарело: с момента расчёта изменилось то, от чего это зависит.",
  "results.staleAt": "Устарело: с момента расчёта {when} изменилось то, от чего это зависит.",
  "results.recalculate": "Пересчитать",
  "results.recalculating": "Пересчёт…",
  "results.saveFailed": "Не удалось сохранить в проекте: {error}",
  "results.notCalculated": "Ещё не рассчитано: по этой железной дороге пока ничего не рассчитано.",
  "results.calculate": "Рассчитать",
  "results.noRun":
    "Полной симуляции для {scenario} ещё нет: пассажиропоток берётся из оценок по формулам, пока она не будет выполнена.",
  "results.runInSimLab": "Запустить в Sim Lab",
  "results.fromRun": "Пассажиропоток из полной симуляции от {when}.",
  "results.calculating": "Расчёт",
  "results.step.railway": "Построение железной дороги",
  "results.step.service": "Планирование движения в будни",
  "results.step.timetable": "Планирование расписания: {day}",
  "results.step.timetables": "Планирование расписаний",
  "results.step.costs": "Расчёт объёмов для затрат",
  "results.step.benefits": "Расчёт времени в пути для выгод",
  "results.timeLeft": "осталось около {time}",
  "results.sec": "{n} с",
  "results.min": "{n} мин",
  "results.waitingMapData": "Ожидание картографических данных OpenStreetMap",
  "results.done": "Готово",
  "results.staleBar": "Таблицы, затраты, расписания и схема устарели: проект изменился после расчёта.",
} satisfies ResultsMessages;
