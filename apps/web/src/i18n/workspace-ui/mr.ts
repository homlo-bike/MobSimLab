import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (mr). */
export const workspaceUiMr = {
  "checks.menu": "तपासण्या",
  "checks.menuCount": "तपासण्या: {errors} त्रुटी, {warnings} इशारे",
  "checks.title": "सर्व मोडच्या तपासण्या",
  "checks.none":
    "अजून तपासण्यासारखे काही नाही. एखादी लाइन, रेल्वे किंवा डेपो काढा, त्याच्या तपासण्या इथे दिसतील.",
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
  "checks.lastOpened": "शेवटच्या वेळी उघडले तेव्हासारख्या",
  "checks.ruleDetail": "नियम: {rule} · {cite}",
  "checkRule.stop_spacing": "थांब्यांमधील अंतर",
  "checkRule.stop_near_junction": "चौकाच्या अगदी आधी थांबा",
  "checks.customGroup": "स्वतःचे नियम",
  "checks.customMin": "{rule}: {what} {value} आहे, किमान {limit} पेक्षा कमी.",
  "checks.customMax": "{rule}: {what} {value} आहे, कमाल {limit} पेक्षा जास्त.",
  "checkRule.brt_corridor": "BRT मार्गिकेची रचना",
  "checks.brtSide":
    "{line}: बस मार्गिका कडेलगत जाते, जिथे वळणारी व उभी वाहने आणि माल पोहोचवणे अडथळा आणतात. BRT Standard रस्त्याच्या मध्यभागी असलेल्या मार्गिकेला सर्वाधिक गुण देते.",
  "checks.brtNoPassing":
    "{line}: स्थानकांवर ओलांडण्याची मार्गिका नाही, त्यामुळे फलाटावरील बस मागच्या बसना अडवते आणि जलद सेवा पुढे जाऊ शकत नाहीत. BRT Standard स्थानकांवर ओलांडण्याच्या मार्गिकांची शिफारस करते.",
  "checkRule.stop_length": "चढ-उतार जागांसाठी थांब्याची लांबी",
  "checkRule.step_free_stops": "थांब्यांवर पायरीशिवाय चढणे",
  "checks.stopShort":
    "{line}: थांबा {stop} {length} लांब आहे, पण {vehicle} वाहनांच्या {areas} चढ-उतार जागांना {need} लागते. बस थांब्यामागील मार्गिकेत रांग लावतात.",
  "checks.stopStepUp":
    "{line}: थांबा {stop}: कड {kerb} उंच आहे आणि वाहनाचा तळ {floor}, वर चढण्याची पायरी {step}, {limit} पेक्षा जास्त. पायरीशिवाय चढण्यासाठी कड उंच करा.",
  "checks.stopStepDown":
    "{line}: थांबा {stop}: कड {kerb} उंच आहे, वाहनाच्या {floor} तळापेक्षा {step} वर, {limit} पेक्षा जास्त. कड खाली करा, नाहीतर दरवाजे त्यावर उघडू शकत नाहीत.",
  "checkRule.platform_width": "फलाटाची रुंदी",
  "checkRule.platform_alignment": "वळणावर किंवा उतारावर फलाट",
  "checks.platformWidthSide":
    "{mode}: बाजूचे फलाट {width} रुंद आहेत, किमान {min} पेक्षा अरुंद ({stations}). वाट पाहणारे कडेच्या धोकादायक भागात गर्दी करतात. रचना नियमांत त्यांना रुंद करा.",
  "checks.platformWidthIsland":
    "{mode}: बेट फलाट {width} रुंद आहेत, किमान {min} पेक्षा अरुंद ({stations}). वाट पाहणारे कडांच्या धोकादायक भागात गर्दी करतात. रचना नियमांत त्यांना रुंद करा.",
  "checkRule.transfer_walk": "बदलासाठी चालणे",
  "checks.transferWalk":
    "{a} आणि {b} एकमेकांना छेदतात, पण त्यांचे सर्वात जवळचे थांबे, {from} आणि {to}, {distance} अंतरावर आहेत, {limit} पेक्षा जास्त: मार्ग बदलणाऱ्यांना खूप चालावे लागते. छेदनबिंदूजवळ प्रत्येक मार्गाचा एक थांबा ठेवा.",
  "checks.spacingShort":
    "{line}: थांबे {from} आणि {to} यांच्यात {distance} अंतर आहे, जे किमान अंतर {limit} पेक्षा कमी आहे.",
  "checks.spacingLong":
    "{line}: थांबे {from} आणि {to} यांच्यात {distance} अंतर आहे, जे कमाल अंतर {limit} पेक्षा जास्त आहे.",
  "checkRule.curve_radius": "वळणाची त्रिज्या",
  "checkRule.gradient": "कमाल चढ-उतार",
  "checkRule.platform_length": "सर्वात लांब गाडीसाठी फलाटाची लांबी",
  "checkRule.track_clearance": "रुळांमधील अंतर",
  "checkRule.switch_placement": "सरळ, समतल रुळावर सांधे",
  "checkRule.signal_spacing": "सिग्नलमधील अंतर आणि ब्रेकिंग अंतर",
  "checkRule.level_crossings": "रेल्वे फाटक",
  "checkRule.terminus_turnback": "मार्गाच्या टोकांवर परत फिरणे",
  "checkRule.stabling_length": "साठवण रुळाची लांबी",
  "checkRule.street_running": "रस्त्यावरील वाहतुकीत ट्राम",
  "checkRule.cycling_and_rails": "सायकलस्वार आणि ट्रामचे रूळ",
  "checkRule.dedicated_lanes": "रस्त्यावरील वाहतुकीत बस",
  "checkRule.line_directness": "थेट मार्ग",
  "checkRule.swept_path": "वळणे आणि थांब्यांवर स्वेप्ट पाथ",
  "checks.streetLine": "रस्ता लाइन · {name}",
  "checks.railway": "रेल्वे",
  "checks.depot": "डेपो · {name}",
  "undo.undo": "पूर्ववत करा",
  "undo.redo": "पुन्हा करा",
  "tour.checks.title": "तपासण्या",
  "tour.checks.body":
    "घंटा सर्व मोडच्या तपासण्या दाखवते, आधी त्रुटी: रस्ता लाइन, रेल्वे, डेपो आणि प्लगइनच्या लाइन. ती कुठे आहे ते पाहण्यासाठी एक निवडा.",
  "settings.serverTab": "सर्व्हर",
  "settings.server.local":
    "MobSimLab या संगणकावर चालत आहे. त्याऐवजी तुम्ही हे ॲप पार्श्वभूमीत चालणाऱ्या MobSimLab सर्व्हरशी जोडू शकता, उदा. Docker सर्व्हर.",
  "settings.server.address": "सर्व्हरचा पत्ता",
  "settings.server.connect": "जोडा",
  "settings.server.note":
    "ॲप सर्व्हर तपासते आणि बदलण्यापूर्वी विचारते. या संगणकावरील प्रकल्प इथेच राहतात: ते .mslab फाइल म्हणून जतन करून हलवा. ॲपच्या सेटिंग्जमध्ये (⌘, किंवा Ctrl+,) तुम्ही परत जाऊ शकता.",
} satisfies WorkspaceUiMessages;
