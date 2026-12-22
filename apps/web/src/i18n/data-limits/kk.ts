import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (kk). */
export const dataLimitsKk = {
  "dl.tab": "Деректер шектеулері",
  "dl.intro":
    "Жоба аумағы, оның карта деректері және жүктелген файлдар қаншалықты үлкен бола алады; өзгеріс қайта іске қоспай-ақ бірден күшіне енеді. Серверді өзін қорғайтын шектеулер, мысалы жад пен күту уақыты, сервер баптауларында қалады.",
  "dl.osmMaxAreaKm2": "OSM импорт аумағы",
  "dl.osmPbfMaxMb": "OSM файл өлшемі",
  "dl.areaMaxMb": "Жоба аумағы деректері",
  "dl.demMaxAreaKm2": "Биіктік импорт аумағы",
  "dl.demUploadMaxMb": "Биіктік файл өлшемі",
  "dl.populationMaxAreaKm2": "Халық импорт аумағы",
  "dl.populationUploadMb": "Халық файл өлшемі",
  "dl.mslabMaxMb": "Жоба файл өлшемі",
  "dl.unitKm2": "км²",
  "dl.unitMb": "МБ",
  "dl.inForceOwn": "Күшінде: {value} {unit}, осында қойылған.",
  "dl.inForceDefault": "Күшінде: {value} {unit}, сервердің әдепкі мәні.",
  "dl.serverDefault": "Сервердің әдепкі мәні: {value} ({env}).",
  "dl.range": "Рұқсат: {min} мен {max} аралығы.",
  "dl.emptyHint":
    "Сервердің әдепкі мәнін қолдану үшін өрісті бос қалдырыңыз. Бүкіл елді толық деңгейде алу ондаған гигабайтты қажет етеді: дәліздерді «Тек негізгі жолдар мен темір жолдар» ретінде сызыңыз.",
} satisfies DataLimitsMessages;
