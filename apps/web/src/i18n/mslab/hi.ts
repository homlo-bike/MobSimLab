import type { MslabMessages } from "./en";

/** .mslab project file messages (hi). */
export const mslabHi = {
  "menu.saveMslab": ".mslab फ़ाइल के रूप में सहेजें",
  "home.openMslab": ".mslab फ़ाइल खोलें",
  "home.openingMslab": "फ़ाइल खुल रही है…",
  "home.openedMslab": "“{name}” को नई परियोजना के रूप में खोला गया।",
  "home.leftOut": "शामिल नहीं किया गया: {list}",
  "mslab.body":
    "परियोजना के चित्र, प्राथमिकताएँ, परिदृश्य और प्लगइन एक फ़ाइल में सहेजता है, जिसे आप किसी भी MobSimLab में फिर से खोल सकते हैं।",
  "mslab.runs": "सहेजे गए सिमुलेशन रन भी शामिल करें (फ़ाइल बड़ी होगी)",
  "mslab.map":
    "स्थिर व्यूअर के लिए मानचित्र डेटा शामिल करें: परियोजना क्षेत्र की सड़कें, इमारतें, जनसंख्या और देश के आँकड़े (फ़ाइल बड़ी होगी; कुछ मिनट लग सकते हैं)",
  "static.empty":
    "इस साइट में अभी कोई परियोजना नहीं है। .mslab फ़ाइलें इसके projects फ़ोल्डर में रखें और tools/add-projects.mjs चलाएँ।",
  "mslab.save": "फ़ाइल सहेजें",
  "savedFiles.title": "सहेजी गई प्रोजेक्ट फ़ाइलें",
  "savedFiles.intro":
    "चुनें कि सहेजी गई .mslab फ़ाइल में क्या रहे। फ़ाइल से खोला गया प्रोजेक्ट यह डेटा तुरंत उपयोग करता है। आकार फ़ाइल को संपीड़ित करने से पहले के हैं।",
  "savedFiles.refresh": "ताज़ा करें",
  "savedFiles.loadFailed": "आकार लोड नहीं हो सके।",
  "savedFiles.whenSaving": "फ़ाइल सहेजते समय बनता है",
  "savedFiles.none": "अभी कोई नहीं",
  "savedFiles.from": "स्रोत: {source}",
  "savedFiles.at": "अंतिम अपडेट {date}",
  "savedFiles.update": "अपडेट करें",
  "savedFiles.updateOf": "{name} अपडेट करें",
  "savedFiles.always": "हमेशा सहेजा जाता है",
  "savedFiles.later": "अभी फ़ाइलों में नहीं सहेजा जाता: किसी बाद के अपडेट में आएगा",
  "savedFiles.include": "{name} को सहेजी गई फ़ाइलों में शामिल करें",
  "savedFiles.total": "अभी फ़ाइलों में सहेजा जाता है: संपीड़न से पहले {size}",
  "savedFiles.design": "ड्रॉइंग और सेटिंग्स",
  "savedFiles.vehicles": "अपने वाहन और बेड़ा",
  "savedFiles.processed": "गणना किए गए परिणाम (समय-सारिणी, तालिकाएँ, GIS, योजनाबद्ध नक्शा)",
  "savedFiles.runs": "सिमुलेशन और माँग रन (OD मैट्रिक्स सहित)",
  "savedFiles.comments": "टिप्पणियाँ और चर्चाएँ",
  "savedFiles.history": "बदलावों का इतिहास",
  "savedFiles.osm": "प्रोजेक्ट क्षेत्र का OpenStreetMap डेटा",
  "savedFiles.liveTiles": "टूल्स द्वारा लाइव लाई गई मानचित्र टाइलें",
  "savedFiles.elevation": "ऊँचाई",
  "savedFiles.population": "जनसंख्या",
  "savedFiles.uploads": "आपकी अपलोड की गई मानचित्र, ऊँचाई और जनसंख्या फ़ाइलें",
  "savedFiles.facts": "स्थान की जानकारी (देश, छुट्टियाँ, जलवायु)",
  "savedFiles.economy": "आर्थिक डेटा (विश्व बैंक)",
  "savedFiles.otherFetched": "अन्य लाया गया डेटा (साझा साइकिलें, पानी की गहराई, स्थान)",
  "savedFiles.viewerMap": "स्थिर व्यूअर के लिए मानचित्र डेटा",
  "mslab.results": "टूल्स द्वारा गणना किए गए परिणाम शामिल करें (प्रोजेक्ट दोबारा गणना किए बिना खुलता है)",
  "mslab.vehicles": "प्रोजेक्ट के अपने वाहन और बेड़ा शामिल करें",
  "mslab.fromPrefs": "ये विकल्प प्रोजेक्ट प्राथमिकताएँ → सहेजी गई प्रोजेक्ट फ़ाइलें से शुरू होते हैं।",
  "mslab.comments": "टिप्पणियाँ और उनकी चर्चाएँ शामिल करें",
  "mslab.history": "बदले गए मानों का इतिहास शामिल करें",
  "mslab.fetched":
    "डाउनलोड किया गया डेटा शामिल करें (मानचित्र टाइलें, ऊँचाई, जनसंख्या, जलवायु और अर्थव्यवस्था के आँकड़े), जैसा प्रोजेक्ट वरीयताओं में चुना गया है",
  "mslab.fromFile": "प्रोजेक्ट फ़ाइल से",
  "missingData.title": "वह डेटा जो फ़ाइल में नहीं था",
  "missingData.body":
    "“{name}” नीचे दिए गए डेटा के बिना खोला गया। जब तक आप न कहें, कुछ भी डाउनलोड नहीं होता। “डाउनलोड” प्रोजेक्ट को उस जगह खोलता है जहाँ से आप डाउनलोड शुरू करते हैं।",
  "missingData.download": "डाउनलोड",
  "missingData.downloadOf": "{name} डाउनलोड करें",
  "missingData.later": "अभी नहीं",
  "missingData.tooLarge":
    "फ़ाइल उस {max} से बड़ी है जो यह MobSimLab खोलता है, इसलिए यह इनके बिना खुली: {list}।",
} satisfies MslabMessages;
