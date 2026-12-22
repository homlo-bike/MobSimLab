import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (te). */
export const dataLimitsTe = {
  "dl.tab": "డేటా పరిమితులు",
  "dl.intro":
    "ఒక ప్రాజెక్ట్ ప్రాంతం, దాని మ్యాప్ డేటా, అప్‌లోడ్ చేసిన ఫైళ్లు ఎంత పెద్దవిగా ఉండవచ్చు; మార్పు పునఃప్రారంభం లేకుండా వెంటనే అమలవుతుంది. మెమరీ, టైమ్‌అవుట్‌ల వంటి సర్వర్‌నే కాపాడే పరిమితులు సర్వర్ సెట్టింగ్‌లలోనే ఉంటాయి.",
  "dl.osmMaxAreaKm2": "OSM దిగుమతి ప్రాంతం",
  "dl.osmPbfMaxMb": "OSM ఫైల్ పరిమాణం",
  "dl.areaMaxMb": "ప్రాజెక్ట్ ప్రాంత డేటా",
  "dl.demMaxAreaKm2": "ఎత్తు దిగుమతి ప్రాంతం",
  "dl.demUploadMaxMb": "ఎత్తు ఫైల్ పరిమాణం",
  "dl.populationMaxAreaKm2": "జనాభా దిగుమతి ప్రాంతం",
  "dl.populationUploadMb": "జనాభా ఫైల్ పరిమాణం",
  "dl.mslabMaxMb": "ప్రాజెక్ట్ ఫైల్ పరిమాణం",
  "dl.unitKm2": "చ.కి.మీ",
  "dl.unitMb": "MB",
  "dl.inForceOwn": "అమలులో: {value} {unit}, ఇక్కడ నిర్ణయించినది.",
  "dl.inForceDefault": "అమలులో: {value} {unit}, సర్వర్ డిఫాల్ట్.",
  "dl.serverDefault": "సర్వర్ డిఫాల్ట్: {value} ({env}).",
  "dl.range": "అనుమతి: {min} నుండి {max} వరకు.",
  "dl.emptyHint":
    "సర్వర్ డిఫాల్ట్‌ను ఉపయోగించడానికి ఫీల్డ్‌ను ఖాళీగా ఉంచండి. పూర్తి వివరాలతో ఒక దేశం మొత్తానికి పదుల గిగాబైట్లు కావాలి: కారిడార్లను “ప్రధాన రహదారులు మరియు రైల్వేలు మాత్రమే”గా గీయండి.",
} satisfies DataLimitsMessages;
