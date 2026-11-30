import type { MslabMessages } from "./en";

/** .mslab project file messages (mr). */
export const mslabMr = {
  "menu.saveMslab": ".mslab फाइल म्हणून जतन करा",
  "home.openMslab": ".mslab फाइल उघडा",
  "home.openingMslab": "फाइल उघडत आहे…",
  "home.openedMslab": "“{name}” नवीन प्रकल्प म्हणून उघडला.",
  "home.leftOut": "वगळले: {list}",
  "mslab.body":
    "प्रकल्पाची रेखाचित्रे, प्राधान्ये, परिस्थिती आणि प्लगइन एका फाइलमध्ये जतन करते, जी तुम्ही कोणत्याही MobSimLab मध्ये पुन्हा उघडू शकता.",
  "mslab.runs": "जतन केलेले सिम्युलेशन रन समाविष्ट करा (फाइल मोठी होईल)",
  "mslab.map":
    "स्थिर व्ह्यूअरसाठी नकाशा डेटा समाविष्ट करा: प्रकल्प क्षेत्रातील रस्ते, इमारती, लोकसंख्या आणि देशाची आकडेवारी (फाइल मोठी होईल; काही मिनिटे लागू शकतात)",
  "static.empty":
    "या साइटवर अजून कोणतेही प्रकल्प नाहीत. .mslab फाइल्स projects फोल्डरमध्ये ठेवा आणि tools/add-projects.mjs चालवा.",
  "mslab.save": "फाइल जतन करा",
  "savedFiles.title": "जतन केलेल्या प्रकल्प फाइल्स",
  "savedFiles.intro":
    "जतन केलेल्या .mslab फाइलमध्ये काय असावे ते निवडा. फाइलमधून उघडलेला प्रकल्प हा डेटा लगेच वापरतो. आकार फाइल संकुचित करण्यापूर्वीचे आहेत.",
  "savedFiles.refresh": "रीफ्रेश करा",
  "savedFiles.loadFailed": "आकार लोड करता आले नाहीत.",
  "savedFiles.whenSaving": "फाइल जतन करताना तयार होतो",
  "savedFiles.none": "अजून काही नाही",
  "savedFiles.from": "स्रोत: {source}",
  "savedFiles.at": "शेवटचे अद्यतन {date}",
  "savedFiles.update": "अद्यतन करा",
  "savedFiles.updateOf": "{name} अद्यतन करा",
  "savedFiles.always": "नेहमी जतन होते",
  "savedFiles.later": "अजून फाइल्समध्ये जतन होत नाही: पुढील अद्यतनात येईल",
  "savedFiles.include": "{name} जतन केलेल्या फाइल्समध्ये समाविष्ट करा",
  "savedFiles.total": "आता फाइल्समध्ये जतन: संकुचनापूर्वी {size}",
  "savedFiles.design": "रेखाटने आणि सेटिंग्ज",
  "savedFiles.vehicles": "स्वतःची वाहने आणि ताफा",
  "savedFiles.processed": "गणना केलेले निकाल (वेळापत्रके, तक्ते, GIS, आराखडा)",
  "savedFiles.runs": "सिम्युलेशन आणि मागणी रन (OD मॅट्रिक्ससह)",
  "savedFiles.comments": "टिप्पण्या आणि चर्चा",
  "savedFiles.history": "बदलांचा इतिहास",
  "savedFiles.osm": "प्रकल्प क्षेत्राचा OpenStreetMap डेटा",
  "savedFiles.liveTiles": "साधनांनी थेट आणलेल्या नकाशा टाइल्स",
  "savedFiles.elevation": "उंची",
  "savedFiles.population": "लोकसंख्या",
  "savedFiles.uploads": "तुम्ही अपलोड केलेल्या नकाशा, उंची आणि लोकसंख्या फाइल्स",
  "savedFiles.facts": "स्थानाची माहिती (देश, सुट्ट्या, हवामान)",
  "savedFiles.economy": "आर्थिक डेटा (जागतिक बँक)",
  "savedFiles.otherFetched": "इतर आणलेला डेटा (सामायिक सायकली, पाण्याची खोली, ठिकाणे)",
  "savedFiles.viewerMap": "स्थिर व्ह्यूअरसाठी नकाशा डेटा",
  "mslab.results": "साधनांनी गणना केलेले निकाल समाविष्ट करा (प्रकल्प पुन्हा गणना न करता उघडतो)",
  "mslab.vehicles": "प्रकल्पाची स्वतःची वाहने आणि ताफा समाविष्ट करा",
  "mslab.fromPrefs": "हे पर्याय प्रकल्प प्राधान्ये → जतन केलेल्या प्रकल्प फाइल्स येथून सुरू होतात.",
  "mslab.comments": "टिप्पण्या आणि चर्चा समाविष्ट करा",
  "mslab.history": "बदललेल्या मूल्यांचा इतिहास समाविष्ट करा",
  "mslab.fetched":
    "डाउनलोड केलेला डेटा समाविष्ट करा (नकाशा टाइल्स, उंची, लोकसंख्या, हवामान आणि अर्थव्यवस्थेचे आकडे), प्रकल्प प्राधान्यांमध्ये निवडल्याप्रमाणे",
  "mslab.fromFile": "प्रकल्प फाइलमधून",
  "missingData.title": "फाइलमध्ये नसलेला डेटा",
  "missingData.body":
    "“{name}” खालील डेटाशिवाय उघडला. तुम्ही सांगेपर्यंत काहीही डाउनलोड होत नाही. “डाउनलोड” प्रकल्प त्या ठिकाणी उघडते जिथून तुम्ही डाउनलोड सुरू करता.",
  "missingData.download": "डाउनलोड",
  "missingData.downloadOf": "{name} डाउनलोड करा",
  "missingData.later": "आत्ता नाही",
  "missingData.tooLarge":
    "फाइल हे MobSimLab उघडते त्या {max} पेक्षा मोठी आहे, म्हणून ती यांच्याशिवाय उघडली: {list}.",
} satisfies MslabMessages;
