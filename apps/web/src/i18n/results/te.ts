import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (te). */
export const resultsTe = {
  "results.saved": "ప్రాజెక్ట్‌తో సేవ్ చేయబడింది.",
  "results.savedAt": "ప్రాజెక్ట్‌తో సేవ్ చేయబడింది, {when}న లెక్కించబడింది.",
  "results.stale": "పాతది: లెక్కించిన తర్వాత ఇది ఆధారపడినది మారింది.",
  "results.staleAt": "పాతది: {when}న లెక్కించిన తర్వాత ఇది ఆధారపడినది మారింది.",
  "results.recalculate": "మళ్లీ లెక్కించండి",
  "results.recalculating": "మళ్లీ లెక్కిస్తోంది…",
  "results.saveFailed": "ప్రాజెక్ట్‌తో సేవ్ చేయడం సాధ్యపడలేదు: {error}",
  "results.noRun":
    "{scenario}కి ఇంకా పూర్తి సిమ్యులేషన్ లేదు: ఒకటి నడిచే వరకు ప్రయాణికుల సంఖ్య సూత్ర అంచనాల నుండి వస్తుంది.",
  "results.openSimLab": "Sim Lab తెరవండి",
  "results.fromRun": "ప్రయాణికుల సంఖ్య {when} నాటి పూర్తి సిమ్యులేషన్ నుండి.",
  "results.fromOlderRun":
    "ప్రయాణికుల సంఖ్య {when} పూర్తి సిమ్యులేషన్ నుండి, Sim Labలో ఎంచుకున్నది (సరికొత్తది కాదు).",
  "results.changedSinceRun":
    "{when} పూర్తి సిమ్యులేషన్ తర్వాత ప్రాజెక్ట్ మారింది: పట్టికలను నవీకరించడానికి Sim Labలో మళ్లీ నడపండి.",
  "results.calculating": "లెక్కిస్తోంది",
  "results.step.railway": "రైల్వే నిర్మించబడుతోంది",
  "results.step.service": "పని దినాల సేవ ప్రణాళిక చేయబడుతోంది",
  "results.step.timetable": "టైమ్‌టేబుల్ ప్రణాళిక చేయబడుతోంది: {day}",
  "results.step.timetables": "టైమ్‌టేబుళ్లు ప్రణాళిక చేయబడుతున్నాయి",
  "results.step.costs": "ఖర్చుల కోసం పరిమాణాలు లెక్కించబడుతున్నాయి",
  "results.step.benefits": "ప్రయోజనాల కోసం ప్రయాణ సమయాలు లెక్కించబడుతున్నాయి",
  "results.timeLeft": "సుమారు {time} మిగిలి ఉంది",
  "results.sec": "{n} సె",
  "results.min": "{n} ని",
  "results.waitingMapData": "OpenStreetMap నుండి మ్యాప్ డేటా కోసం వేచి ఉంది",
  "results.done": "పూర్తయింది",
  "results.staleBar":
    "పట్టికలు, ఖర్చులు, టైమ్‌టేబుళ్లు మరియు స్కీమాటిక్ పాతవి: లెక్కించిన తర్వాత ప్రాజెక్ట్ మారింది.",
  "results.notCalculated": "ఇంకా లెక్కించలేదు: ఈ రైల్వే నుండి ఇంకా ఏదీ లెక్కించలేదు.",
  "results.notCalculatedRun":
    "ఇంకా లెక్కించలేదు: ఈ రైల్వే నుండి ఇంకా ఏదీ లెక్కించలేదు. లెక్కించడానికి Sim Labలో నడపండి.",
  "results.staleBarRun":
    "పట్టికలు, ఖర్చులు, టైమ్‌టేబుళ్లు మరియు స్కీమాటిక్ పాతవి: లెక్కించిన తర్వాత ప్రాజెక్ట్ మారింది. వాటిని నవీకరించడానికి Sim Labలో నడపండి.",
} satisfies ResultsMessages;
