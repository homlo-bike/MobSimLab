import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (es). */
export const dataLimitsEs = {
  "dl.tab": "Límites de datos",
  "dl.intro":
    "Qué tamaño pueden tener el área de un proyecto, sus datos de mapa y los archivos subidos; un cambio se aplica al momento, sin reiniciar. Los límites que protegen al propio servidor, como la memoria y los tiempos de espera, siguen en la configuración del servidor.",
  "dl.osmMaxAreaKm2": "Área importación OSM",
  "dl.osmPbfMaxMb": "Tamaño archivo OSM",
  "dl.areaMaxMb": "Datos área proyecto",
  "dl.demMaxAreaKm2": "Área importación elevación",
  "dl.demUploadMaxMb": "Tamaño archivo elevación",
  "dl.populationMaxAreaKm2": "Área importación población",
  "dl.populationUploadMb": "Tamaño archivo población",
  "dl.mslabMaxMb": "Tamaño archivo proyecto",
  "dl.unitKm2": "km²",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "Vigente: {value} {unit}, fijado aquí.",
  "dl.inForceDefault": "Vigente: {value} {unit}, el valor por defecto del servidor.",
  "dl.serverDefault": "Por defecto del servidor: {value} ({env}).",
  "dl.range": "Permitido: de {min} a {max}.",
  "dl.emptyHint":
    "Deje un campo vacío para usar el valor por defecto del servidor. Un país entero con todo detalle necesita decenas de gigabytes: dibuje los corredores como «Solo carreteras principales y ferrocarriles».",
} satisfies DataLimitsMessages;
