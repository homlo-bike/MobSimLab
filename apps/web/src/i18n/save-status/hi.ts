import type { SaveStatusMessages } from "./en";

/** Save symbol messages (hi). */
export const saveStatusHi = {
  "save.savedAt": "{time} पर सहेजा गया",
  "save.notSaved": "सहेजा नहीं गया",
  "save.notSavedYet": "अभी सहेजा नहीं गया",
  "save.noConnection": "कनेक्शन नहीं",
  "save.noServer": "सर्वर से कोई कनेक्शन नहीं है।",
  "save.deviceOfflineShort": "डिवाइस ऑफ़लाइन",
  "save.deviceOffline": "यह डिवाइस ऑफ़लाइन है।",
  "save.reconnecting": "फिर से जुड़ रहा है…",
  "save.connected": "जुड़ा हुआ",
  "save.conflictShort": "सहेजने में टकराव",
  "save.kept.one": "{count} ड्रॉइंग सहेजे जाने तक इसी डिवाइस पर रखी गई है।",
  "save.kept.other": "{count} ड्रॉइंग सहेजे जाने तक इसी डिवाइस पर रखी गई हैं।",
  "save.notKept.one": "{count} ड्रॉइंग इस डिवाइस पर नहीं रखी जा सकी: सहेजे जाने तक यह पेज खुला रखें।",
  "save.notKept.other": "{count} ड्रॉइंग इस डिवाइस पर नहीं रखी जा सकीं: सहेजे जाने तक यह पेज खुला रखें।",
  "save.discarded": "छोड़े गए बदलाव (उनका इस्तेमाल करें)",
  "save.bringBack": "वापस लाएँ: {drawing} ({time})",
  "save.details": "सहेजना और कनेक्शन",
  "save.connection": "कनेक्शन",
  "save.changes": "बदलाव",
} satisfies SaveStatusMessages;
