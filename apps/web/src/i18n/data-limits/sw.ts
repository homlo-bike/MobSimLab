import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (sw). */
export const dataLimitsSw = {
  "dl.tab": "Mipaka ya data",
  "dl.intro":
    "Ukubwa wa juu wa eneo la mradi, data yake ya ramani na faili zinazopakiwa; mabadiliko yanaanza kutumika mara moja, bila kuwasha upya. Mipaka inayolinda seva yenyewe, kama kumbukumbu na muda wa kusubiri, inabaki kwenye mipangilio ya seva.",
  "dl.osmMaxAreaKm2": "Eneo la OSM",
  "dl.osmPbfMaxMb": "Ukubwa wa faili OSM",
  "dl.areaMaxMb": "Data ya eneo",
  "dl.demMaxAreaKm2": "Eneo la miinuko",
  "dl.demUploadMaxMb": "Ukubwa wa faili miinuko",
  "dl.populationMaxAreaKm2": "Eneo la idadi",
  "dl.populationUploadMb": "Ukubwa wa faili idadi",
  "dl.mslabMaxMb": "Ukubwa wa faili mradi",
  "dl.unitKm2": "km²",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "Inatumika: {value} {unit}, imewekwa hapa.",
  "dl.inForceDefault": "Inatumika: {value} {unit}, chaguo-msingi la seva.",
  "dl.serverDefault": "Chaguo-msingi la seva: {value} ({env}).",
  "dl.range": "Inaruhusiwa: {min} hadi {max}.",
  "dl.emptyHint":
    "Acha sehemu wazi ili kutumia chaguo-msingi la seva. Nchi nzima kwa undani kamili inahitaji gigabaiti makumi: chora korido kama “Barabara kuu na reli tu”.",
} satisfies DataLimitsMessages;
