import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (hi). */
export const workspaceUiHi = {
  "checks.menu": "जाँचें",
  "checks.menuCount": "जाँचें: {errors} त्रुटियाँ, {warnings} चेतावनियाँ",
  "checks.title": "सभी मोड की जाँचें",
  "checks.none": "अभी जाँचने को कुछ नहीं है। कोई लाइन, रेलवे या डिपो बनाइए, उसकी जाँचें यहाँ दिखेंगी।",
  "checks.filter.all": "All",
  "checks.filter.error": "Errors",
  "checks.filter.warning": "Warnings",
  "checks.noErrors": "No errors",
  "checks.noWarnings": "No warnings",
  "fix.setRadius": "Set radius {radius}",
  "fix.widenAll": "Widen all curves",
  "fix.showPoint": "Show point",
  "fix.showSteepest": "Show steepest part",
  "fix.makeElevated": "Make elevated",
  "fix.makeUnderground": "Make underground",
  "fix.advice.rampLength": "Lengthen the track, or move the level change further from its end.",
  "fix.advice.stationGround": "Make the station elevated or underground, or regrade the street.",
  "fix.setStorage": "Set to storage",
  "fix.deleteTrack": "Delete track",
  "fix.selectTrack": "Select track",
  "fix.removeExtraPoints": "Remove extra points",
  "fix.addChangeover": "Add changeover point",
  "fix.matchLevel": "Match joined level",
  "fix.deleteChangeover": "Delete changeover point",
  "fix.advice.joinStorage": "Join its station track to a running track.",
  "fix.advice.sameGauge": "Join a track of the same gauge.",
  "checks.lastOpened": "पिछली बार खोलने के समय जैसी",
  "checks.ruleDetail": "नियम: {rule} · {cite}",
  "checkRule.stop_spacing": "स्टॉप के बीच दूरी",
  "checkRule.stop_near_junction": "चौराहे से ठीक पहले स्टॉप",
  "checks.customGroup": "अपने नियम",
  "checks.customMin": "{rule}: {what} {value} है, न्यूनतम {limit} से कम।",
  "checks.customMax": "{rule}: {what} {value} है, अधिकतम {limit} से अधिक।",
  "checkRule.brt_corridor": "BRT गलियारे का लेआउट",
  "checks.brtSide":
    "{line}: बस मार्ग कर्ब के साथ चलता है, जहाँ मुड़ने और खड़े होने वाले वाहन और डिलीवरी बाधा डालते हैं। BRT Standard सड़क के बीच के बस मार्ग को सबसे अधिक अंक देता है।",
  "checks.brtNoPassing":
    "{line}: स्टेशनों पर ओवरटेक लेन नहीं है, इसलिए प्लेटफ़ॉर्म पर खड़ी बस पीछे की बसों को रोकती है और एक्सप्रेस सेवाएँ आगे नहीं निकल सकतीं। BRT Standard स्टेशनों पर ओवरटेक लेन की सलाह देता है।",
  "checkRule.stop_length": "लोडिंग स्थानों के लिए स्टॉप की लंबाई",
  "checkRule.step_free_stops": "स्टॉप पर बिना सीढ़ी चढ़ना",
  "checks.stopShort":
    "{line}: स्टॉप {stop} की लंबाई {length} है, पर {vehicle} वाहनों के {areas} लोडिंग स्थानों को {need} चाहिए। बसें स्टॉप के पीछे लेन में कतार लगाती हैं।",
  "checks.stopStepUp":
    "{line}: स्टॉप {stop}: कर्ब {kerb} ऊँचा है और वाहन का फ़र्श {floor}, ऊपर का कदम {step}, {limit} से अधिक। बिना सीढ़ी चढ़ने के लिए कर्ब ऊँचा करें।",
  "checks.stopStepDown":
    "{line}: स्टॉप {stop}: कर्ब {kerb} ऊँचा है, वाहन के {floor} फ़र्श से {step} ऊपर, {limit} से अधिक। कर्ब नीचा करें, वरना दरवाज़े उसके ऊपर नहीं खुल सकते।",
  "checkRule.platform_width": "प्लेटफ़ॉर्म की चौड़ाई",
  "checkRule.platform_alignment": "मोड़ या ढलान पर प्लेटफ़ॉर्म",
  "checks.platformWidthSide":
    "{mode}: साइड प्लेटफ़ॉर्म {width} चौड़े हैं, न्यूनतम {min} से कम ({stations})। प्रतीक्षा करने वाले किनारे के खतरे वाले क्षेत्र में भीड़ लगाते हैं। इन्हें डिज़ाइन नियमों में चौड़ा करें।",
  "checks.platformWidthIsland":
    "{mode}: आइलैंड प्लेटफ़ॉर्म {width} चौड़े हैं, न्यूनतम {min} से कम ({stations})। प्रतीक्षा करने वाले किनारों के खतरे वाले क्षेत्रों में भीड़ लगाते हैं। इन्हें डिज़ाइन नियमों में चौड़ा करें।",
  "checkRule.transfer_walk": "बदलाव के लिए पैदल दूरी",
  "checks.transferWalk":
    "{a} और {b} एक-दूसरे को काटती हैं, पर उनके सबसे पास के स्टॉप, {from} और {to}, {distance} दूर हैं, {limit} से अधिक: लाइन बदलने वाले दूर तक चलते हैं। दोनों लाइनों का एक-एक स्टॉप क्रॉसिंग के पास रखें।",
  "checks.spacingShort":
    "{line}: स्टॉप {from} और {to} के बीच {distance} की दूरी है, जो न्यूनतम दूरी {limit} से कम है।",
  "checks.spacingLong":
    "{line}: स्टॉप {from} और {to} के बीच {distance} की दूरी है, जो अधिकतम दूरी {limit} से अधिक है।",
  "checkRule.curve_radius": "वक्र त्रिज्या",
  "checkRule.gradient": "अधिकतम ढलान",
  "checkRule.platform_length": "सबसे लंबी ट्रेन के लिए प्लेटफ़ॉर्म की लंबाई",
  "checkRule.track_clearance": "पटरियों के बीच दूरी",
  "checkRule.switch_placement": "सीधी, समतल पटरी पर कांटे",
  "checkRule.signal_spacing": "सिग्नल अंतर और ब्रेकिंग दूरी",
  "checkRule.level_crossings": "समपार फाटक",
  "checkRule.terminus_turnback": "लाइन के सिरों पर वापसी",
  "checkRule.stabling_length": "स्टेबलिंग लाइन की लंबाई",
  "checkRule.street_running": "सड़क यातायात में ट्राम",
  "checkRule.cycling_and_rails": "साइकिल सवार और ट्राम की पटरियाँ",
  "checkRule.dedicated_lanes": "सड़क यातायात में बसें",
  "checkRule.line_directness": "सीधा मार्ग",
  "checkRule.swept_path": "मोड़ों और स्टॉप पर स्वेप्ट पाथ",
  "checks.streetLine": "सड़क लाइन · {name}",
  "checks.railway": "रेलवे",
  "checks.depot": "डिपो · {name}",
  "undo.undo": "पूर्ववत करें",
  "undo.redo": "फिर से करें",
  "tour.checks.title": "जाँचें",
  "tour.checks.body":
    "घंटी सभी मोड की जाँचें दिखाती है, पहले त्रुटियाँ: सड़क लाइनें, रेलवे, डिपो और प्लगइन की लाइनें। कोई एक चुनें और देखें कि वह कहाँ है।",
  "settings.serverTab": "सर्वर",
  "settings.server.local":
    "MobSimLab इस कंप्यूटर पर चल रहा है। इसके बजाय आप इस ऐप को पृष्ठभूमि में चल रहे MobSimLab सर्वर से जोड़ सकते हैं, जैसे Docker सर्वर।",
  "settings.server.address": "सर्वर का पता",
  "settings.server.connect": "जोड़ें",
  "settings.server.note":
    "ऐप सर्वर की जाँच करता है और बदलने से पहले पूछता है। इस कंप्यूटर के प्रोजेक्ट यहीं रहते हैं: उन्हें .mslab फ़ाइलों के रूप में सहेजकर ले जाएँ। आप ऐप की सेटिंग्स (⌘, या Ctrl+,) में वापस जा सकते हैं।",
} satisfies WorkspaceUiMessages;
