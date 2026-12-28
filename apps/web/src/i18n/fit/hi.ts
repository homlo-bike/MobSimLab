import type { FitMessages } from "./en";

/** Fit report messages (hi). */
export const fitHi = {
  "tnav.demand.fit": "मॉडल मिलान",
  "fit.title": "मॉडल मिलान",
  "fit.intro":
    "पूर्ण सिमुलेशन की कार्यदिवस चढ़ाई की तुलना देखे गए आँकड़ों से करता है। 5 से कम GEH अच्छा मिलान है; इसके लिए दैनिक आँकड़े {hours} घंटों में बाँटे जाते हैं, क्योंकि GEH घंटेवार प्रवाह के लिए है।",
  "fit.noRun": "तुलना के लिए Sim Lab में यात्री संख्या के साथ पूर्ण सिमुलेशन चलाएँ।",
  "fit.nothing": "अभी कुछ देखा नहीं गया। देखी गई गिनतियाँ अपलोड करें या नीचे हर स्टॉप की चढ़ाई लिखें।",
  "fit.counts": "देखी गई गिनतियाँ",
  "fit.stations": "लिखी गई चढ़ाई",
  "fit.col.set": "अवलोकन",
  "fit.col.compared": "तुलना हुई",
  "fit.col.geh": "GEH 5 से कम",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{total} में से {matched}",
  "fit.col.item": "लाइन या स्टॉप",
  "fit.col.observed": "देखा गया",
  "fit.col.modelled": "मॉडल",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "लाइन",
  "fit.kind.stop": "स्टॉप",
  "fit.notInRun": "रन में नहीं",
  "fit.rows": "हर गिनती ({n})",
  "fit.rowsTyped": "हर स्टॉप ({n})",
  "fit.shares": "साधन हिस्सेदारी",
  "fit.col.mode": "साधन",
  "fit.mode.transit": "सार्वजनिक परिवहन",
  "fit.mode.car": "कार",
  "fit.mode.walk": "पैदल",
  "fit.mode.cycle": "साइकिल",
  "fit.carKm": "औसत कार यात्रा",
  "fit.upload": "गिनतियाँ अपलोड CSV",
  "fit.uploadHelp":
    "कॉलम kind (line या stop), id (पहचान या नाम) और कार्यदिवस चढ़ाई। यह पहले सहेजी गिनतियों की जगह लेता है, और Sim Lab के रन इन्हीं पर कैलिब्रेट होते हैं।",
  "fit.remove": "गिनतियाँ हटाएँ",
} satisfies FitMessages;
