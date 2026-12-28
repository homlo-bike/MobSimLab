import { simlabEn } from "./en";

/** ru messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabRu: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "Моделируйте всю систему или один период на сервере. Консоль показывает каждый шаг по ходу работы.",
  "simlab.full": "Полное моделирование",
  "simlab.period": "Один период",
  "simlab.check.capacity": "Найти максимальную вместимость",
  "simlab.check.ridership": "Оценки пассажиропотока",
  "simlab.check.peaks": "Моделировать пики на улицах",
  "simlab.check.conflicts": "Считать конфликты транспорта",
  "simlab.run": "Запустить моделирование",
  "simlab.noLines": "Сначала добавьте линии",
  "simlab.journeyFirst": "Сначала запустите полное моделирование.",
  "simlab.step": "Шаг {n} из {total}: {step}",
  "simlab.step.calendar": "Данные дня",
  "simlab.step.movement": "Движение, {day}",
  "simlab.step.capacity": "Вместимость, {period}",
  "simlab.step.road": "Пик на улицах, {peak}",
  "simlab.step.ridership": "Пассажиропоток",
  "simlab.step.ferry": "Паромы, {period}",
  "simlab.ferry.roundTrip": "Оборот",
  "simlab.ferry.trips": "{n} рейсов за период",
  "simlab.ferry.vessels": "Суда",
  "simlab.ferry.berthWaits": "Ожидание причала",
  "simlab.ferry.berthWaitsHint": "за прогон, всего {min} мин",
  "simlab.ferry.pierWaits":
    "{pier}: {waits} ожиданий за прогон, всего {min} мин (причальных мест: {berths}).",
  "simlab.ferry.left":
    "После периода суда в среднем всё ещё опаздывают на {min} мин: стоянки на конечных слишком коротки, чтобы нагнать.",
  "simlab.ferry.method":
    "Каждая паромная линия прогнана {runs} раз с поздними отправлениями железнодорожного теста; отправление с опозданием более {late} считается поздним. Судно ждёт у пристани, пока все причальные места заняты. Линии с общей пристанью получают её места каждая.",
  "simlab.ridership.full":
    "{trips} поездок в день, из них {transit} на общественном транспорте (зон: {zones}).",
  "simlab.ridership.quick":
    "Быстрая оценка: {trips} поездок в день, из них {transit} на общественном транспорте (зон: {zones}, объединены для скорости).",
  "simlab.ridership.note": "Пассажиропоток не смоделирован: {note}.",
  "simlab.done": "Моделирование завершено.",
  "simlab.paused": "Моделирование приостановлено.",
  "simlab.stopped": "Моделирование остановлено.",
  "simlab.pause": "Пауза",
  "simlab.resume": "Продолжить",
  "simlab.saved": "Сохранённые моделирования",
  "simlab.showInTables": "Показать в Таблицах",
  "simlab.shownInTables": "Показана в Таблицах",
  "simlab.runRecord": "Запись запуска",
  "simlab.none": "Сохранённых моделирований пока нет.",
  "simlab.tag": "Сценарий: {name}",
  "simlab.tagHidden":
    "Карта не может переключиться на сценарий этого запуска, {name}: он в архиве или удалён.",
  "simlab.status.paused": "Приостановлено",
  "simlab.stopFirst": "Сначала остановите",
  "simlab.replay": "Воспроизведение",
  "simlab.day": "День",
  "simlab.time": "Время",
  "simlab.prefs.title": "Моделирование",
};
