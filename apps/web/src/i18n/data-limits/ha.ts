import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (ha). */
export const dataLimitsHa = {
  "dl.tab": "Iyakokin bayanai",
  "dl.intro":
    "Girman da yankin aiki, bayanan taswirarsa da fayilolin da aka loda za su iya kai; canji yana aiki nan take, ba tare da sake kunnawa ba. Iyakokin da ke kare sabar kanta, kamar ƙwaƙwalwa da lokacin jira, suna nan a saitunan sabar.",
  "dl.osmMaxAreaKm2": "Yankin shigo OSM",
  "dl.osmPbfMaxMb": "Girman fayil OSM",
  "dl.areaMaxMb": "Bayanan yankin aiki",
  "dl.demMaxAreaKm2": "Yankin tsayin ƙasa",
  "dl.demUploadMaxMb": "Girman fayil tsayi",
  "dl.populationMaxAreaKm2": "Yankin yawan jama'a",
  "dl.populationUploadMb": "Girman fayil jama'a",
  "dl.mslabMaxMb": "Girman fayil aiki",
  "dl.unitKm2": "km²",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "Mai aiki: {value} {unit}, an saita a nan.",
  "dl.inForceDefault": "Mai aiki: {value} {unit}, tsohuwar ƙimar sabar.",
  "dl.serverDefault": "Tsohuwar ƙimar sabar: {value} ({env}).",
  "dl.range": "An yarda: daga {min} zuwa {max}.",
  "dl.emptyHint":
    "Bar filin babu komai don amfani da tsohuwar ƙimar sabar. Ƙasa gaba ɗaya da cikakken bayani tana buƙatar gigabyte da yawa: zana hanyoyi a matsayin “Manyan hanyoyi da layin dogo kawai”.",
} satisfies DataLimitsMessages;
