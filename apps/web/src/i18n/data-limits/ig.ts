import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (ig). */
export const dataLimitsIg = {
  "dl.tab": "Oke data",
  "dl.intro":
    "Otú mpaghara ọrụ, data maapụ ya na faịlụ ndị e bulitere nwere ike isi buru ibu; mgbanwe na-arụ ọrụ ozugbo, na-enweghị ịmalitegharị. Oke ndị na-echebe sava n'onwe ya, dị ka ebe nchekwa na oge nchere, na-anọ na ntọala sava.",
  "dl.osmMaxAreaKm2": "Mpaghara mbubata OSM",
  "dl.osmPbfMaxMb": "Nha faịlụ OSM",
  "dl.areaMaxMb": "Data mpaghara ọrụ",
  "dl.demMaxAreaKm2": "Mpaghara elu ala",
  "dl.demUploadMaxMb": "Nha faịlụ elu ala",
  "dl.populationMaxAreaKm2": "Mpaghara ọnụọgụ mmadụ",
  "dl.populationUploadMb": "Nha faịlụ ọnụọgụ",
  "dl.mslabMaxMb": "Nha faịlụ ọrụ",
  "dl.unitKm2": "km²",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "Na-arụ ọrụ: {value} {unit}, e debere ebe a.",
  "dl.inForceDefault": "Na-arụ ọrụ: {value} {unit}, ndabara sava.",
  "dl.serverDefault": "Ndabara sava: {value} ({env}).",
  "dl.range": "Enyere ikike: site na {min} ruo {max}.",
  "dl.emptyHint":
    "Hapụ oghere ahụ ka ọ tọgbọ chakoo iji jiri ndabara sava. Mba dum n'ozuzu zuru ezu chọrọ ọtụtụ gigabyte: see ụzọ dị ka “Naanị okporo ụzọ ukwu na ụzọ ụgbọ oloko”.",
} satisfies DataLimitsMessages;
