import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (mr). */
export const resultsMr = {
  "results.saved": "प्रकल्पासोबत जतन केले.",
  "results.savedAt": "प्रकल्पासोबत जतन केले, {when} रोजी गणना केली.",
  "results.stale": "कालबाह्य: गणनेनंतर ज्यावर हे अवलंबून आहे त्यात बदल झाला आहे.",
  "results.staleAt": "कालबाह्य: {when} रोजीच्या गणनेनंतर ज्यावर हे अवलंबून आहे त्यात बदल झाला आहे.",
  "results.recalculate": "पुन्हा गणना करा",
  "results.recalculating": "पुन्हा गणना होत आहे…",
  "results.saveFailed": "प्रकल्पासोबत जतन करता आले नाही: {error}",
  "results.noRun":
    "{scenario} चे अजून पूर्ण सिम्युलेशन नाही: एक चालेपर्यंत प्रवासी संख्या सूत्र अंदाजांतून येते.",
  "results.openSimLab": "Sim Lab उघडा",
  "results.fromRun": "प्रवासी संख्या {when} च्या पूर्ण सिम्युलेशनमधून.",
  "results.fromOlderRun":
    "प्रवासी संख्या {when} च्या पूर्ण सिम्युलेशनमधून, Sim Lab मध्ये निवडलेले (सर्वात नवीन नाही).",
  "results.changedSinceRun":
    "{when} च्या पूर्ण सिम्युलेशननंतर प्रकल्प बदलला आहे: तक्ते अद्ययावत करण्यासाठी ते Sim Lab मध्ये पुन्हा चालवा.",
  "results.calculating": "गणना होत आहे",
  "results.step.railway": "रेल्वे तयार होत आहे",
  "results.step.service": "कामकाजाच्या दिवसाच्या सेवेचे नियोजन होत आहे",
  "results.step.timetable": "वेळापत्रकाचे नियोजन होत आहे: {day}",
  "results.step.timetables": "वेळापत्रकांचे नियोजन होत आहे",
  "results.step.costs": "खर्चासाठी परिमाणांची गणना होत आहे",
  "results.step.benefits": "लाभांसाठी प्रवास वेळेची गणना होत आहे",
  "results.timeLeft": "सुमारे {time} बाकी",
  "results.sec": "{n} से",
  "results.min": "{n} मि",
  "results.waitingMapData": "OpenStreetMap कडून नकाशा डेटाची प्रतीक्षा",
  "results.done": "पूर्ण",
  "results.staleBar": "तक्ते, खर्च, वेळापत्रके आणि आराखडा जुने आहेत: गणनेनंतर प्रकल्प बदलला आहे.",
  "results.notCalculated": "अद्याप गणना झालेली नाही: या रेल्वेवरून अद्याप काहीही काढलेले नाही.",
  "results.notCalculatedRun":
    "अद्याप गणना झालेली नाही: या रेल्वेवरून अद्याप काहीही काढलेले नाही. गणना करण्यासाठी Sim Lab मध्ये चालवा.",
  "results.staleBarRun":
    "तक्ते, खर्च, वेळापत्रके आणि आराखडा जुने आहेत: गणनेनंतर प्रकल्प बदलला आहे. ते अद्ययावत करण्यासाठी Sim Lab मध्ये चालवा.",
} satisfies ResultsMessages;
