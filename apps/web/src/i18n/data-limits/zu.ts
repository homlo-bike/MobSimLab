import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (zu). */
export const dataLimitsZu = {
  "dl.tab": "Imikhawulo yedatha",
  "dl.intro":
    "Ukuthi indawo yephrojekthi, idatha yayo yebalazwe namafayela alayishiwe angaba makhulu kangakanani; ushintsho lusebenza ngokushesha, ngaphandle kokuqala kabusha. Imikhawulo evikela iseva uqobo, njengememori nezikhathi zokulinda, ihlala kuzilungiselelo zeseva.",
  "dl.osmMaxAreaKm2": "Indawo yokungenisa i-OSM",
  "dl.osmPbfMaxMb": "Usayizi wefayela le-OSM",
  "dl.areaMaxMb": "Idatha yendawo yephrojekthi",
  "dl.demMaxAreaKm2": "Indawo yokuphakama",
  "dl.demUploadMaxMb": "Usayizi wefayela lokuphakama",
  "dl.populationMaxAreaKm2": "Indawo yenani labantu",
  "dl.populationUploadMb": "Usayizi wefayela labantu",
  "dl.mslabMaxMb": "Usayizi wefayela lephrojekthi",
  "dl.unitKm2": "km²",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "Kuyasebenza: {value} {unit}, kusethwe lapha.",
  "dl.inForceDefault": "Kuyasebenza: {value} {unit}, okuzenzakalelayo kweseva.",
  "dl.serverDefault": "Okuzenzakalelayo kweseva: {value} ({env}).",
  "dl.range": "Kuvunyelwe: kusuka ku-{min} kuya ku-{max}.",
  "dl.emptyHint":
    "Shiya inkambu ingenalutho ukuze usebenzise okuzenzakalelayo kweseva. Izwe lonke ngemininingwane ephelele lidinga amashumi ama-gigabyte: dweba imizila njengokuthi “Imigwaqo emikhulu nojantshi kuphela”.",
} satisfies DataLimitsMessages;
