import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (uk). */
export const dataLimitsUk = {
  "dl.tab": "Ліміти даних",
  "dl.intro":
    "Наскільки великими можуть бути область проєкту, її картографічні дані та завантажені файли; зміна діє одразу, без перезапуску. Ліміти, що захищають сам сервер, як-от пам'ять і тайм-аути, лишаються в налаштуваннях сервера.",
  "dl.osmMaxAreaKm2": "Область імпорту OSM",
  "dl.osmPbfMaxMb": "Розмір файлу OSM",
  "dl.areaMaxMb": "Дані області проєкту",
  "dl.demMaxAreaKm2": "Область імпорту висот",
  "dl.demUploadMaxMb": "Розмір файлу висот",
  "dl.populationMaxAreaKm2": "Область імпорту населення",
  "dl.populationUploadMb": "Розмір файлу населення",
  "dl.mslabMaxMb": "Розмір файлу проєкту",
  "dl.unitKm2": "км²",
  "dl.unitMb": "МБ",
  "dl.inForceOwn": "Діє: {value} {unit}, задано тут.",
  "dl.inForceDefault": "Діє: {value} {unit}, типове значення сервера.",
  "dl.serverDefault": "Типово на сервері: {value} ({env}).",
  "dl.range": "Дозволено: від {min} до {max}.",
  "dl.emptyHint":
    "Залиште поле порожнім, щоб використати типове значення сервера. Ціла країна з повною деталізацією потребує десятків гігабайтів: малюйте коридори як «Лише головні дороги й залізниці».",
} satisfies DataLimitsMessages;
