import type { AgentSessionsMessages } from "./en";

/** Agent session messages (hi). */
export const agentSessionsHi = {
  "session.project": "प्रोजेक्ट",
  "session.choose": "प्रोजेक्ट चुनें",
  "session.account": "कोई प्रोजेक्ट नहीं: खाता सत्र",
  "session.help":
    "एजेंट केवल इसी एक प्रोजेक्ट में काम करता है और आपके किसी अन्य प्रोजेक्ट तक नहीं पहुँचता। खाता सत्र कोई प्रोजेक्ट नहीं पढ़ता: वह केवल प्रोजेक्ट फ़ाइलें दिखा, बना, कॉपी और खोल सकता है। किसी दूसरे प्रोजेक्ट में काम करने के लिए वहाँ नया सत्र जोड़ें।",
  "session.inProject": "प्रोजेक्ट: {project}",
  "session.accountBadge": "खाता सत्र: केवल प्रोजेक्ट दिखाता, बनाता, कॉपी करता और खोलता है",
} satisfies AgentSessionsMessages;
