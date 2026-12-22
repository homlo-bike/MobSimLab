import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (uz). */
export const dataLimitsUz = {
  "dl.tab": "Ma'lumot cheklovlari",
  "dl.intro":
    "Loyiha hududi, uning xarita ma'lumotlari va yuklangan fayllar qanchalik katta bo'lishi mumkin; o'zgarish qayta ishga tushirmasdan darhol kuchga kiradi. Serverning o'zini himoya qiladigan cheklovlar, masalan xotira va kutish vaqtlari, server sozlamalarida qoladi.",
  "dl.osmMaxAreaKm2": "OSM import hududi",
  "dl.osmPbfMaxMb": "OSM fayl hajmi",
  "dl.areaMaxMb": "Loyiha hududi ma'lumoti",
  "dl.demMaxAreaKm2": "Balandlik import hududi",
  "dl.demUploadMaxMb": "Balandlik fayl hajmi",
  "dl.populationMaxAreaKm2": "Aholi import hududi",
  "dl.populationUploadMb": "Aholi fayl hajmi",
  "dl.mslabMaxMb": "Loyiha fayl hajmi",
  "dl.unitKm2": "km²",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "Amalda: {value} {unit}, shu yerda belgilangan.",
  "dl.inForceDefault": "Amalda: {value} {unit}, server standarti.",
  "dl.serverDefault": "Server standarti: {value} ({env}).",
  "dl.range": "Ruxsat: {min} dan {max} gacha.",
  "dl.emptyHint":
    "Server standartidan foydalanish uchun maydonni bo'sh qoldiring. Butun mamlakat to'liq tafsilotda o'nlab gigabayt talab qiladi: yo'laklarni «Faqat asosiy yo'llar va temir yo'llar» sifatida chizing.",
} satisfies DataLimitsMessages;
