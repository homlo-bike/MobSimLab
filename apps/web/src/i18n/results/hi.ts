import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (hi). */
export const resultsHi = {
  "results.saved": "प्रोजेक्ट के साथ सहेजा गया।",
  "results.savedAt": "प्रोजेक्ट के साथ सहेजा गया, {when} को गणना की गई।",
  "results.stale": "पुराना: गणना के बाद से जिस पर यह निर्भर है उसमें बदलाव हुआ है।",
  "results.staleAt": "पुराना: {when} की गणना के बाद से जिस पर यह निर्भर है उसमें बदलाव हुआ है।",
  "results.recalculate": "फिर से गणना करें",
  "results.recalculating": "फिर से गणना हो रही है…",
  "results.saveFailed": "प्रोजेक्ट के साथ सहेजा नहीं जा सका: {error}",
  "results.noRun":
    "{scenario} का अभी कोई पूर्ण सिमुलेशन नहीं: जब तक एक न चले, यात्री संख्या सूत्र अनुमानों से आती है।",
  "results.openSimLab": "Sim Lab खोलें",
  "results.fromRun": "यात्री संख्या {when} के पूर्ण सिमुलेशन से।",
  "results.fromOlderRun": "यात्री संख्या {when} के पूर्ण सिमुलेशन से, Sim Lab में चुना गया (सबसे नया नहीं)।",
  "results.changedSinceRun":
    "{when} के पूर्ण सिमुलेशन के बाद परियोजना बदल गई है: तालिकाएँ अद्यतन करने के लिए इसे Sim Lab में फिर से चलाएँ।",
  "results.calculating": "गणना हो रही है",
  "results.step.railway": "रेलवे बनाया जा रहा है",
  "results.step.service": "कार्यदिवस की सेवा की योजना बन रही है",
  "results.step.timetable": "समय-सारणी की योजना बन रही है: {day}",
  "results.step.timetables": "समय-सारणियों की योजना बन रही है",
  "results.step.costs": "लागत के लिए मात्राओं की गणना हो रही है",
  "results.step.benefits": "लाभ के लिए यात्रा समय की गणना हो रही है",
  "results.timeLeft": "लगभग {time} शेष",
  "results.sec": "{n} से",
  "results.min": "{n} मि",
  "results.waitingMapData": "OpenStreetMap से मानचित्र डेटा की प्रतीक्षा है",
  "results.done": "पूरा हुआ",
  "results.staleBar": "तालिकाएँ, लागतें, समय-सारणियाँ और आरेख पुराने हैं: गणना के बाद परियोजना बदल गई है।",
  "results.notCalculated": "अभी गणना नहीं हुई: इस रेलवे से अभी तक कुछ भी नहीं निकाला गया है।",
  "results.notCalculatedRun":
    "अभी गणना नहीं हुई: इस रेलवे से अभी तक कुछ भी नहीं निकाला गया है। गणना के लिए Sim Lab में चलाएँ।",
  "results.staleBarRun":
    "तालिकाएँ, लागतें, समय-सारणियाँ और आरेख पुराने हैं: गणना के बाद परियोजना बदल गई है। इन्हें अद्यतन करने के लिए Sim Lab में चलाएँ।",
} satisfies ResultsMessages;
