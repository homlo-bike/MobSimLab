import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (ru). */
export const dataLimitsRu = {
  "dl.tab": "Лимиты данных",
  "dl.intro":
    "Насколько большими могут быть область проекта, её картографические данные и загружаемые файлы; изменение действует сразу, без перезапуска. Лимиты, которые защищают сам сервер, например память и тайм-ауты, остаются в настройках сервера.",
  "dl.osmMaxAreaKm2": "Область импорта OSM",
  "dl.osmPbfMaxMb": "Размер файла OSM",
  "dl.areaMaxMb": "Данные области проекта",
  "dl.demMaxAreaKm2": "Область импорта высот",
  "dl.demUploadMaxMb": "Размер файла высот",
  "dl.populationMaxAreaKm2": "Область импорта населения",
  "dl.populationUploadMb": "Размер файла населения",
  "dl.mslabMaxMb": "Размер файла проекта",
  "dl.unitKm2": "км²",
  "dl.unitMb": "МБ",
  "dl.inForceOwn": "Действует: {value} {unit}, задано здесь.",
  "dl.inForceDefault": "Действует: {value} {unit}, значение сервера по умолчанию.",
  "dl.serverDefault": "По умолчанию на сервере: {value} ({env}).",
  "dl.range": "Допустимо: от {min} до {max}.",
  "dl.emptyHint":
    "Оставьте поле пустым, чтобы использовать значение сервера по умолчанию. Целая страна с полной детализацией требует десятков гигабайт: рисуйте коридоры как «Только главные дороги и железные дороги».",
} satisfies DataLimitsMessages;
