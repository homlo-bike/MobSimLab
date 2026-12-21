import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (it). */
export const dataLimitsIt = {
  "dl.tab": "Limiti dei dati",
  "dl.intro":
    "Quanto possono essere grandi l'area di un progetto, i suoi dati cartografici e i file caricati; una modifica vale subito, senza riavvio. I limiti che proteggono il server stesso, come memoria e tempi massimi, restano nelle impostazioni del server.",
  "dl.osmMaxAreaKm2": "Area importazione OSM",
  "dl.osmPbfMaxMb": "Dimensione file OSM",
  "dl.areaMaxMb": "Dati area progetto",
  "dl.demMaxAreaKm2": "Area importazione altimetria",
  "dl.demUploadMaxMb": "Dimensione file altimetria",
  "dl.populationMaxAreaKm2": "Area importazione popolazione",
  "dl.populationUploadMb": "Dimensione file popolazione",
  "dl.mslabMaxMb": "Dimensione file progetto",
  "dl.unitKm2": "km²",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "In vigore: {value} {unit}, impostato qui.",
  "dl.inForceDefault": "In vigore: {value} {unit}, il valore predefinito del server.",
  "dl.serverDefault": "Predefinito del server: {value} ({env}).",
  "dl.range": "Consentito: da {min} a {max}.",
  "dl.emptyHint":
    "Lascia vuoto un campo per usare il valore predefinito del server. Un intero paese al massimo dettaglio richiede decine di gigabyte: disegna i corridoi come «Solo strade principali e ferrovie».",
} satisfies DataLimitsMessages;
