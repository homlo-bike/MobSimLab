import type { FitMessages } from "./en";

/** Fit report messages (mr). */
export const fitMr = {
  "tnav.demand.fit": "मॉडेल जुळणी",
  "fit.title": "मॉडेल जुळणी",
  "fit.intro":
    "पूर्ण सिम्युलेशनमधील कामकाजाच्या दिवसाच्या चढणाऱ्यांची तुलना निरीक्षित आकड्यांशी करते. 5 पेक्षा कमी GEH म्हणजे चांगली जुळणी; त्यासाठी दैनिक आकडे {hours} तासांत विभागले जातात, कारण GEH तासवार प्रवाहासाठी आहे.",
  "fit.noRun": "तुलनेसाठी Sim Lab मध्ये प्रवासी संख्येसह पूर्ण सिम्युलेशन चालवा.",
  "fit.nothing":
    "अजून काही निरीक्षित नाही. निरीक्षित मोजण्या अपलोड करा किंवा खाली प्रत्येक थांब्याचे चढणारे लिहा.",
  "fit.counts": "निरीक्षित मोजण्या",
  "fit.stations": "लिहिलेले चढणारे",
  "fit.col.set": "निरीक्षणे",
  "fit.col.compared": "तुलना झाली",
  "fit.col.geh": "GEH 5 पेक्षा कमी",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{total} पैकी {matched}",
  "fit.col.item": "मार्ग किंवा थांबा",
  "fit.col.observed": "निरीक्षित",
  "fit.col.modelled": "मॉडेल",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "मार्ग",
  "fit.kind.stop": "थांबा",
  "fit.notInRun": "रनमध्ये नाही",
  "fit.rows": "प्रत्येक मोजणी ({n})",
  "fit.rowsTyped": "प्रत्येक थांबा ({n})",
  "fit.shares": "साधन वाटा",
  "fit.col.mode": "साधन",
  "fit.mode.transit": "सार्वजनिक वाहतूक",
  "fit.mode.car": "कार",
  "fit.mode.walk": "चालत",
  "fit.mode.cycle": "सायकल",
  "fit.carKm": "सरासरी कार प्रवास",
  "fit.upload": "मोजण्या अपलोड CSV",
  "fit.uploadHelp":
    "स्तंभ kind (line किंवा stop), id (ओळख किंवा नाव) आणि कामकाजाच्या दिवसाचे चढणारे. हे आधी जतन केलेल्या मोजण्यांची जागा घेते, आणि Sim Lab चे रन यांवर कॅलिब्रेट होतात.",
  "fit.remove": "मोजण्या काढा",
} satisfies FitMessages;
