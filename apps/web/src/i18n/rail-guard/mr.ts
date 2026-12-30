import type { RailGuardMessages } from "./en";

/** Rail guard messages (mr). */
export const railGuardMr = {
  "railGuard.title": "एजंटांकडून रेल्वे जतन",
  "railGuard.help":
    "रेल्वे थेट जतन करणाऱ्या प्रत्येक एजंटने पाळायचे नियम. एखाद्या व्यक्तीचे स्वतःचे जतन कधीही अडवले जात नाही, तसेच बदल पुनरावलोकनासाठी सुचवणारे एजंटही नाहीत.",
  "railGuard.tracks": "संरक्षित ट्रॅक",
  "railGuard.tracksHelp":
    "ट्रॅक आयडी जे एजंट बदलू किंवा काढू शकत नाहीत, किंवा त्यांवर स्विच जोडू, बदलू किंवा काढू शकत नाहीत. स्वल्पविरामाने वेगळे करा; रिकामे: काहीही नाही.",
  "railGuard.move": "एका जतनात स्विचचे कमाल हलवणे, मी",
  "railGuard.moveHelp": "रिकामे: मर्यादा नाही.",
  "railGuard.cooldown": "एखाद्या व्यक्तीच्या रेल्वे जतनानंतर विराम, मिनिटे",
  "railGuard.cooldownHelp":
    "व्यक्तीने जतन केल्यानंतर इतका वेळ एजंट रेल्वे जतन करू शकत नाहीत. रिकामे: विराम नाही.",
  "railGuard.saved": "नियम जतन केले.",
  "railGuard.owners": "हे नियम फक्त प्रकल्पाचे मालक बदलतात.",
  "railGuard.badTracks": "ट्रॅक आयडी स्वल्पविरामाने वेगळे केलेले पूर्णांक आहेत.",
} satisfies RailGuardMessages;
