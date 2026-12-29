import type { FitMessages } from "./en";

/** Fit report messages (uk). */
export const fitUk = {
  "tnav.demand.fit": "Відповідність моделі",
  "fit.title": "Відповідність моделі",
  "fit.intro":
    "Порівнює посадки робочого дня повного моделювання зі спостережуваними. GEH нижче 5 вважається добрим збігом; денні значення для нього розподіляються на {hours} год, бо GEH призначений для годинних потоків.",
  "fit.noRun": "Виконайте в Sim Lab повне моделювання з кроком «Пасажиропотік», щоб порівняти.",
  "fit.nothing": "Поки нічого не спостерігалося. Введіть нижче посадки по зупинках.",
  "fit.counts": "Спостережувані підрахунки",
  "fit.stations": "Введені посадки",
  "fit.col.set": "Спостереження",
  "fit.col.compared": "Порівняно",
  "fit.col.geh": "GEH нижче 5",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} з {total}",
  "fit.col.item": "Лінія або зупинка",
  "fit.col.observed": "Спостереження",
  "fit.col.modelled": "Модель",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "Лінія",
  "fit.kind.stop": "Зупинка",
  "fit.notInRun": "Немає в розрахунку",
  "fit.rows": "Кожен підрахунок ({n})",
  "fit.rowsTyped": "Кожна зупинка ({n})",
  "fit.shares": "Частки видів транспорту",
  "fit.col.mode": "Вид транспорту",
  "fit.mode.transit": "Громадський транспорт",
  "fit.mode.car": "Автомобіль",
  "fit.mode.walk": "Пішки",
  "fit.mode.cycle": "Велосипед",
  "fit.carKm": "Середня поїздка авто",
  "fit.typedHelp": "Розрахунки Sim Lab калібруються за посадками, введеними для зупинок.",
  "fit.remove": "Видалити підрахунки",
  "fit.removeConfirm":
    "Видалити всі імпортовані підрахунки ({count})? Знову імпортувати їх може лише ШІ-агент.",
} satisfies FitMessages;
