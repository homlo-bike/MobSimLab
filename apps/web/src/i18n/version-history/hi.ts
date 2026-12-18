import type { VersionHistoryMessages } from "./en";

/** Version history messages (hi). */
export const versionHistoryHi = {
  "history.title": "संस्करण इतिहास",
  "history.kept":
    "हर सहेजना रखा जाता है: पिछले 24 घंटों के सभी, फिर एक सप्ताह तक हर घंटे का एक, फिर 90 दिनों तक हर दिन का एक।",
  "history.part": "भाग",
  "history.version": "संस्करण {n}",
  "history.current": "वर्तमान",
  "history.agent": "{name} (एजेंट)",
  "history.stations": "स्टेशन: {n}",
  "history.tracks": "ट्रैक: {n}",
  "history.km": "ट्रैक किमी: {n}",
  "history.lines": "लाइनें: {n}",
  "history.restoredFrom": "संस्करण {n} से पुनर्स्थापित",
  "history.preview": "मानचित्र पर देखें",
  "history.restore": "पुनर्स्थापित करें",
  "history.restored": "संस्करण {n} को संस्करण {m} के रूप में पुनर्स्थापित किया गया।",
  "history.clash": "किसी ने अभी यह भाग सहेजा है। फिर से कोशिश करें।",
  "history.unsaved": "आपके नवीनतम बदलाव अभी सहेजे जा रहे हैं। थोड़ी देर में फिर से कोशिश करें।",
  "history.empty": "अभी कोई संस्करण नहीं रखा गया है।",
  "history.more": "पुराने संस्करण दिखाएँ",
  "history.previewing":
    "{when} का संस्करण {n} मानचित्र पर बैंगनी रंग में दिखाया जा रहा है। परियोजना नहीं बदलती।",
  "history.back": "इतिहास पर वापस",
  "history.closePreview": "पूर्वावलोकन बंद करें",
  "history.bigRemoval":
    "यह बदलाव रेलवे के {total} स्टेशनों, ट्रैकों और स्विचों में से {removed} हटाता है। जब तक आप न चुनें, यह सहेजा नहीं जाएगा।",
  "history.saveAnyway": "फिर भी सहेजें",
  "history.deleteOlder": "पुराने संस्करण हटाएँ",
  "history.deleteOlderAsk": "मौजूदा को छोड़कर सभी संस्करण हटाएँ? इसे पूर्ववत नहीं किया जा सकता।",
  "history.deletedOlder": "{n} पुराने संस्करण हटाए गए।",
} satisfies VersionHistoryMessages;
