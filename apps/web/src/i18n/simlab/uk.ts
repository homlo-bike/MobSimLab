import { simlabEn } from "./en";

/** uk messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabUk: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "Моделюйте всю систему або один період на сервері. Консоль показує кожен крок під час роботи.",
  "simlab.full": "Повне моделювання",
  "simlab.period": "Один період",
  "simlab.check.capacity": "Знайти максимальну місткість",
  "simlab.check.ridership": "Оцінки пасажиропотоку",
  "simlab.check.peaks": "Моделювати піки на вулицях",
  "simlab.check.conflicts": "Рахувати конфлікти транспорту",
  "simlab.run": "Запустити моделювання",
  "simlab.noLines": "Спершу додайте лінії",
  "simlab.journeyFirst": "Спершу запустіть повне моделювання.",
  "simlab.step": "Крок {n} із {total}: {step}",
  "simlab.step.calendar": "Дані дня",
  "simlab.step.movement": "Рух, {day}",
  "simlab.step.capacity": "Місткість, {period}",
  "simlab.step.road": "Пік на вулицях, {peak}",
  "simlab.step.ridership": "Пасажиропотік",
  "simlab.step.ferry": "Пороми, {period}",
  "simlab.ferry.roundTrip": "Оборот",
  "simlab.ferry.trips": "{n} рейсів за період",
  "simlab.ferry.vessels": "Судна",
  "simlab.ferry.berthWaits": "Очікування причалу",
  "simlab.ferry.berthWaitsHint": "за прогін, усього {min} хв",
  "simlab.ferry.pierWaits":
    "{pier}: {waits} очікувань за прогін, усього {min} хв (причальних місць: {berths}).",
  "simlab.ferry.left":
    "Після періоду судна в середньому ще запізнюються на {min} хв: стоянки на кінцевих закороткі, щоб надолужити.",
  "simlab.ferry.method":
    "Кожну поромну лінію прогнано {runs} разів із пізніми відправленнями залізничного тесту; відправлення із запізненням понад {late} вважається пізнім. Судно чекає біля пристані, поки всі причальні місця зайняті. Лінії зі спільною пристанню мають її місця кожна.",
  "simlab.ridership.full": "{trips} поїздок на день, з них {transit} громадським транспортом (зон: {zones}).",
  "simlab.ridership.quick":
    "Швидка оцінка: {trips} поїздок на день, з них {transit} громадським транспортом (зон: {zones}, об'єднані для швидкості).",
  "simlab.ridership.note": "Пасажиропотік не змодельовано: {note}.",
  "simlab.done": "Моделювання завершено.",
  "simlab.paused": "Моделювання призупинено.",
  "simlab.stopped": "Моделювання зупинено.",
  "simlab.pause": "Пауза",
  "simlab.resume": "Продовжити",
  "simlab.saved": "Збережені моделювання",
  "simlab.none": "Збережених моделювань ще немає.",
  "simlab.tag": "Сценарій: {name}",
  "simlab.tagHidden": "Мапа не може перейти до сценарію цього запуску, {name}: його архівовано або видалено.",
  "simlab.status.paused": "Призупинено",
  "simlab.stopFirst": "Спершу зупиніть",
  "simlab.replay": "Відтворення",
  "simlab.day": "День",
  "simlab.time": "Час",
  "simlab.prefs.title": "Моделювання",
};
