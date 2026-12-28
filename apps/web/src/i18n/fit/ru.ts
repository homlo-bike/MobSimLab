import type { FitMessages } from "./en";

/** Fit report messages (ru). */
export const fitRu = {
  "tnav.demand.fit": "Соответствие модели",
  "fit.title": "Соответствие модели",
  "fit.intro":
    "Сравнивает посадки рабочего дня полного моделирования с наблюдаемыми. GEH ниже 5 считается хорошим совпадением; дневные значения для него распределяются на {hours} ч, так как GEH рассчитан на часовые потоки.",
  "fit.noRun": "Выполните в Sim Lab полное моделирование с шагом «Пассажиропоток», чтобы сравнить.",
  "fit.nothing":
    "Наблюдений пока нет. Загрузите наблюдаемые подсчёты или введите ниже посадки по остановкам.",
  "fit.counts": "Наблюдаемые подсчёты",
  "fit.stations": "Введённые посадки",
  "fit.col.set": "Наблюдения",
  "fit.col.compared": "Сравнено",
  "fit.col.geh": "GEH ниже 5",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} из {total}",
  "fit.col.item": "Линия или остановка",
  "fit.col.observed": "Наблюдение",
  "fit.col.modelled": "Модель",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "Линия",
  "fit.kind.stop": "Остановка",
  "fit.notInRun": "Нет в расчёте",
  "fit.rows": "Каждый подсчёт ({n})",
  "fit.rowsTyped": "Каждая остановка ({n})",
  "fit.shares": "Доли видов транспорта",
  "fit.col.mode": "Вид транспорта",
  "fit.mode.transit": "Общественный транспорт",
  "fit.mode.car": "Автомобиль",
  "fit.mode.walk": "Пешком",
  "fit.mode.cycle": "Велосипед",
  "fit.carKm": "Средняя поездка на авто",
  "fit.upload": "Загрузить подсчёты CSV",
  "fit.uploadHelp":
    "Столбцы kind (line или stop), id (идентификатор или название) и посадки рабочего дня. Заменяет сохранённые ранее подсчёты, и расчёты Sim Lab калибруются по ним.",
  "fit.remove": "Удалить подсчёты",
} satisfies FitMessages;
