import type { AgentSessionsMessages } from "./en";

/** Agent session messages (hi). */
export const agentSessionsHi = {
  "session.project": "वे प्रोजेक्ट जिनमें यह एजेंट काम करता है",
  "session.choose": "एक या अधिक प्रोजेक्ट चुनें",
  "session.account": "कोई प्रोजेक्ट नहीं: खाता सत्र",
  "session.help":
    "एजेंट केवल चुने गए प्रोजेक्टों में काम करता है और किसी अन्य तक नहीं पहुँचता। खाता सत्र कोई प्रोजेक्ट नहीं पढ़ता: वह केवल प्रोजेक्ट फ़ाइलें दिखा, बना, कॉपी और खोल सकता है।",
  "session.inProject": "प्रोजेक्ट: {projects}",
  "session.accountBadge": "खाता सत्र: केवल प्रोजेक्ट दिखाता, बनाता, कॉपी करता और खोलता है",
} satisfies AgentSessionsMessages;
