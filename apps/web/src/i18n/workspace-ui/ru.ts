import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (ru). */
export const workspaceUiRu = {
  "checks.menu": "Проверки",
  "checks.menuCount": "Проверки: ошибок {errors}, предупреждений {warnings}",
  "checks.title": "Проверки всех режимов",
  "checks.none":
    "Пока нечего проверять. Нарисуйте линию, железную дорогу или депо, и проверки появятся здесь.",
  "checks.filter.all": "All",
  "checks.filter.error": "Errors",
  "checks.filter.warning": "Warnings",
  "checks.noErrors": "No errors",
  "checks.noWarnings": "No warnings",
  "fix.setRadius": "Set radius {radius}",
  "fix.widenAll": "Widen all curves",
  "fix.showPoint": "Show point",
  "fix.showSteepest": "Show steepest part",
  "fix.makeElevated": "Make elevated",
  "fix.makeUnderground": "Make underground",
  "fix.advice.rampLength": "Lengthen the track, or move the level change further from its end.",
  "fix.advice.stationGround": "Make the station elevated or underground, or regrade the street.",
  "fix.setStorage": "Set to storage",
  "fix.deleteTrack": "Delete track",
  "fix.selectTrack": "Select track",
  "fix.removeExtraPoints": "Remove extra points",
  "fix.addChangeover": "Add changeover point",
  "fix.matchLevel": "Match joined level",
  "fix.deleteChangeover": "Delete changeover point",
  "fix.advice.joinStorage": "Join its station track to a running track.",
  "fix.advice.sameGauge": "Join a track of the same gauge.",
  "checks.lastOpened": "на момент последнего открытия",
  "checks.ruleDetail": "Правило: {rule} · {cite}",
  "checkRule.stop_spacing": "Расстояние между остановками",
  "checkRule.stop_near_junction": "Остановка прямо перед перекрёстком",
  "checks.customGroup": "Свои правила",
  "checks.customMin": "{rule}: {what} — {value}, меньше минимума {limit}.",
  "checks.customMax": "{rule}: {what} — {value}, больше максимума {limit}.",
  "checkRule.brt_corridor": "Устройство коридора BRT",
  "checks.brtSide":
    "{line}: выделенная полоса идёт вдоль бордюров, где мешают поворачивающие и паркующиеся машины и доставка. BRT Standard выше всего оценивает полосу посреди дороги.",
  "checks.brtNoPassing":
    "{line}: у станций нет полосы обгона, поэтому автобус у платформы задерживает следующие, а экспрессы не могут обогнать. BRT Standard рекомендует полосы обгона у станций.",
  "checkRule.stop_length": "Длина остановки для её мест посадки",
  "checkRule.step_free_stops": "Посадка без ступенек на остановках",
  "checks.stopShort":
    "{line}: остановка {stop} длиной {length}, но {areas} мест посадки для машин длиной {vehicle} нужно {need}. Автобусы ждут в полосе за остановкой.",
  "checks.stopStepUp":
    "{line}: остановка {stop}: бордюр {kerb}, пол машины {floor}, ступенька вверх {step}, больше {limit}. Поднимите бордюр для посадки без ступенек.",
  "checks.stopStepDown":
    "{line}: остановка {stop}: бордюр {kerb}, на {step} выше пола машины {floor}, больше {limit}. Опустите бордюр, иначе двери не откроются над ним.",
  "checkRule.platform_width": "Ширина платформы",
  "checkRule.platform_alignment": "Платформы на кривых и уклонах",
  "checks.platformWidthSide":
    "{mode}: боковые платформы шириной {width}, уже минимума {min} ({stations}). Ожидающие толпятся в опасной зоне у края. Расширьте их в правилах проектирования.",
  "checks.platformWidthIsland":
    "{mode}: островные платформы шириной {width}, уже минимума {min} ({stations}). Ожидающие толпятся в опасных зонах у краёв. Расширьте их в правилах проектирования.",
  "checkRule.transfer_walk": "Пешая пересадка",
  "checks.transferWalk":
    "{a} и {b} пересекаются, но их ближайшие остановки, {from} и {to}, в {distance} друг от друга, дальше {limit}: пересаживающимся далеко идти. Поставьте остановку каждой линии у пересечения.",
  "checks.spacingShort":
    "{line}: остановки {from} и {to} находятся в {distance} друг от друга — ближе наименьшего расстояния {limit}.",
  "checks.spacingLong":
    "{line}: остановки {from} и {to} находятся в {distance} друг от друга — дальше наибольшего расстояния {limit}.",
  "checkRule.curve_radius": "Радиус кривой",
  "checkRule.gradient": "Максимальный уклон",
  "checkRule.platform_length": "Длина платформы для самого длинного поезда",
  "checkRule.track_clearance": "Расстояние между путями",
  "checkRule.switch_placement": "Стрелки на прямом горизонтальном пути",
  "checkRule.signal_spacing": "Расстояние между сигналами и тормозной путь",
  "checkRule.level_crossings": "Переезды",
  "checkRule.terminus_turnback": "Оборот на конечных",
  "checkRule.stabling_length": "Длина путей отстоя",
  "checkRule.street_running": "Трамваи в потоке автотранспорта",
  "checkRule.cycling_and_rails": "Велосипедисты и трамвайные рельсы",
  "checkRule.dedicated_lanes": "Автобусы в потоке автотранспорта",
  "checkRule.line_directness": "Прямой маршрут",
  "checkRule.swept_path": "Габаритная полоса на поворотах и остановках",
  "checks.streetLine": "Уличная линия · {name}",
  "checks.railway": "Железная дорога",
  "checks.depot": "Депо · {name}",
  "undo.undo": "Отменить",
  "undo.redo": "Повторить",
  "tour.checks.title": "Проверки",
  "tour.checks.body":
    "Колокольчик показывает проверки всех режимов, сначала ошибки: уличные линии, железную дорогу, депо и линии плагинов. Выберите проверку, чтобы увидеть, где она.",
  "settings.serverTab": "Сервер",
  "settings.server.local":
    "MobSimLab работает на этом компьютере. Вместо этого можно подключить приложение к серверу MobSimLab, работающему в фоне, например к серверу Docker.",
  "settings.server.address": "Адрес сервера",
  "settings.server.connect": "Подключить",
  "settings.server.note":
    "Приложение проверит сервер и спросит перед переключением. Проекты на этом компьютере останутся здесь: переносите их, сохраняя как файлы .mslab. Вернуться можно в Настройках приложения (⌘, или Ctrl+,).",
} satisfies WorkspaceUiMessages;
