import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (uk). */
export const resultsUk = {
  "results.saved": "Збережено разом із проєктом.",
  "results.savedAt": "Збережено разом із проєктом, обчислено {when}.",
  "results.stale": "Застаріло: відтоді, як це обчислено, змінилося те, від чого воно залежить.",
  "results.staleAt": "Застаріло: відтоді, як це обчислено {when}, змінилося те, від чого воно залежить.",
  "results.recalculate": "Перерахувати",
  "results.recalculating": "Перерахунок…",
  "results.saveFailed": "Не вдалося зберегти разом із проєктом: {error}",
  "results.noRun":
    "Повної симуляції для {scenario} ще немає: пасажиропотік береться з оцінок за формулами, доки її не буде виконано.",
  "results.openSimLab": "Відкрити Sim Lab",
  "results.fromRun": "Пасажиропотік із повної симуляції від {when}.",
  "results.fromOlderRun": "Пасажиропотік із повної симуляції від {when}, вибраної в Sim Lab (не найновішої).",
  "results.changedSinceRun":
    "Проєкт змінився після повної симуляції від {when}: запустіть її знову в Sim Lab, щоб оновити таблиці.",
  "results.calculating": "Розрахунок",
  "results.step.railway": "Побудова залізниці",
  "results.step.service": "Планування руху в будні",
  "results.step.timetable": "Планування розкладу: {day}",
  "results.step.timetables": "Планування розкладів",
  "results.step.costs": "Розрахунок обсягів для витрат",
  "results.step.benefits": "Розрахунок часу в дорозі для вигод",
  "results.timeLeft": "залишилося близько {time}",
  "results.sec": "{n} с",
  "results.min": "{n} хв",
  "results.waitingMapData": "Очікування картографічних даних OpenStreetMap",
  "results.done": "Готово",
  "results.staleBar": "Таблиці, витрати, розклади та схема застаріли: проєкт змінено після розрахунку.",
  "results.notCalculated": "Ще не розраховано: за цією залізницею ще нічого не розраховано.",
  "results.notCalculatedRun":
    "Ще не розраховано: за цією залізницею ще нічого не розраховано. Запустіть у Sim Lab, щоб розрахувати.",
  "results.staleBarRun":
    "Таблиці, витрати, розклади та схема застаріли: проєкт змінено після розрахунку. Запустіть у Sim Lab, щоб оновити їх.",
} satisfies ResultsMessages;
