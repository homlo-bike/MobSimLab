import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (uk). */
export const workspaceUiUk = {
  "checks.menu": "Перевірки",
  "checks.menuCount": "Перевірки: помилок {errors}, попереджень {warnings}",
  "checks.title": "Перевірки всіх режимів",
  "checks.none":
    "Поки що нічого перевіряти. Намалюйте лінію, залізницю або депо, і перевірки з’являться тут.",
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
  "checks.lastOpened": "станом на останнє відкриття",
  "checks.ruleDetail": "Правило: {rule} · {cite}",
  "checkRule.stop_spacing": "Відстань між зупинками",
  "checkRule.stop_near_junction": "Зупинка безпосередньо перед перехрестям",
  "checks.customGroup": "Власні правила",
  "checks.customMin": "{rule}: {what} — {value}, менше за мінімум {limit}.",
  "checks.customMax": "{rule}: {what} — {value}, більше за максимум {limit}.",
  "checkRule.brt_corridor": "Устрій коридору BRT",
  "checks.brtSide":
    "{line}: автобусна смуга йде вздовж бордюрів, де заважають машини, що повертають чи паркуються, і доставка. BRT Standard найвище оцінює смугу посередині дороги.",
  "checks.brtNoPassing":
    "{line}: станції не мають смуги обгону, тож автобус біля платформи затримує наступні, а експреси не можуть обігнати. BRT Standard радить смуги обгону на станціях.",
  "checkRule.stop_length": "Довжина зупинки для її місць посадки",
  "checkRule.step_free_stops": "Посадка без сходинок на зупинках",
  "checks.stopShort":
    "{line}: зупинка {stop} завдовжки {length}, але {areas} місць посадки для машин завдовжки {vehicle} потребують {need}. Автобуси чекають у смузі за зупинкою.",
  "checks.stopStepUp":
    "{line}: зупинка {stop}: бордюр {kerb}, підлога машини {floor}, сходинка вгору {step}, більше за {limit}. Підніміть бордюр для посадки без сходинок.",
  "checks.stopStepDown":
    "{line}: зупинка {stop}: бордюр {kerb}, на {step} вище підлоги машини {floor}, більше за {limit}. Опустіть бордюр, інакше двері не відчиняться над ним.",
  "checkRule.platform_width": "Ширина платформи",
  "checkRule.platform_alignment": "Платформи на кривих і схилах",
  "checks.platformWidthSide":
    "{mode}: бічні платформи завширшки {width}, вужчі за мінімум {min} ({stations}). Ті, хто чекає, тиснуться в небезпечній зоні біля краю. Розширте їх у правилах проєктування.",
  "checks.platformWidthIsland":
    "{mode}: острівні платформи завширшки {width}, вужчі за мінімум {min} ({stations}). Ті, хто чекає, тиснуться в небезпечних зонах біля країв. Розширте їх у правилах проєктування.",
  "checkRule.transfer_walk": "Піша пересадка",
  "checks.transferWalk":
    "{a} і {b} перетинаються, але їхні найближчі зупинки, {from} і {to}, за {distance} одна від одної, далі за {limit}: тим, хто пересідає, далеко йти. Поставте зупинку кожної лінії біля перетину.",
  "checks.spacingShort":
    "{line}: зупинки {from} і {to} розташовані за {distance} одна від одної — ближче за найменшу відстань {limit}.",
  "checks.spacingLong":
    "{line}: зупинки {from} і {to} розташовані за {distance} одна від одної — далі за найбільшу відстань {limit}.",
  "checkRule.curve_radius": "Радіус кривої",
  "checkRule.gradient": "Найбільший ухил",
  "checkRule.platform_length": "Довжина платформи для найдовшого поїзда",
  "checkRule.track_clearance": "Відстань між коліями",
  "checkRule.switch_placement": "Стрілки на прямій горизонтальній колії",
  "checkRule.signal_spacing": "Відстань між сигналами та гальмівний шлях",
  "checkRule.level_crossings": "Переїзди",
  "checkRule.terminus_turnback": "Оберт на кінцевих",
  "checkRule.stabling_length": "Довжина колій відстою",
  "checkRule.street_running": "Трамваї в потоці автотранспорту",
  "checkRule.cycling_and_rails": "Велосипедисти та трамвайні рейки",
  "checkRule.dedicated_lanes": "Автобуси в потоці автотранспорту",
  "checkRule.line_directness": "Прямий маршрут",
  "checkRule.swept_path": "Габаритна смуга на поворотах і зупинках",
  "checks.streetLine": "Вулична лінія · {name}",
  "checks.railway": "Залізниця",
  "checks.depot": "Депо · {name}",
  "undo.undo": "Скасувати",
  "undo.redo": "Повторити",
  "tour.checks.title": "Перевірки",
  "tour.checks.body":
    "Дзвоник показує перевірки всіх режимів, спершу помилки: вуличні лінії, залізницю, депо та лінії плагінів. Виберіть одну, щоб побачити, де вона.",
  "settings.serverTab": "Сервер",
  "settings.server.local":
    "MobSimLab працює на цьому комп’ютері. Натомість можна під’єднати застосунок до сервера MobSimLab, що працює у фоні, наприклад до сервера Docker.",
  "settings.server.address": "Адреса сервера",
  "settings.server.connect": "Під’єднати",
  "settings.server.note":
    "Застосунок перевірить сервер і запитає перед перемиканням. Проєкти на цьому комп’ютері залишаться тут: переносьте їх, зберігаючи як файли .mslab. Повернутися можна в Налаштуваннях застосунку (⌘, або Ctrl+,).",
} satisfies WorkspaceUiMessages;
