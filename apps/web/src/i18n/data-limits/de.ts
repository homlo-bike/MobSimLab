import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (de). */
export const dataLimitsDe = {
  "dl.tab": "Datenlimits",
  "dl.intro":
    "Wie groß ein Projektgebiet, seine Kartendaten und hochgeladene Dateien sein dürfen; eine Änderung gilt sofort, ohne Neustart. Limits, die den Server selbst schützen, etwa Speicher und Zeitlimits, bleiben in den Servereinstellungen.",
  "dl.osmMaxAreaKm2": "OSM-Importgebiet",
  "dl.osmPbfMaxMb": "OSM-Dateigröße",
  "dl.areaMaxMb": "Kartendaten Projektgebiet",
  "dl.demMaxAreaKm2": "Höhenimport-Gebiet",
  "dl.demUploadMaxMb": "Höhendatei-Größe",
  "dl.populationMaxAreaKm2": "Bevölkerungsimport-Gebiet",
  "dl.populationUploadMb": "Bevölkerungsdatei-Größe",
  "dl.mslabMaxMb": "Projektdatei-Größe",
  "dl.unitKm2": "km²",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "Gilt: {value} {unit}, hier festgelegt.",
  "dl.inForceDefault": "Gilt: {value} {unit}, der Server-Standard.",
  "dl.serverDefault": "Server-Standard: {value} ({env}).",
  "dl.range": "Erlaubt: {min} bis {max}.",
  "dl.emptyHint":
    "Lassen Sie ein Feld leer, um den Server-Standard zu verwenden. Ein ganzes Land in voller Detailstufe braucht Dutzende Gigabyte: zeichnen Sie Korridore als „Nur Hauptstraßen und Eisenbahnen“.",
} satisfies DataLimitsMessages;
