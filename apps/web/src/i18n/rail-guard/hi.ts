import type { RailGuardMessages } from "./en";

/** Rail guard messages (hi). */
export const railGuardHi = {
  "railGuard.title": "एजेंटों द्वारा रेलवे सहेजना",
  "railGuard.help":
    "नियम जिनका पालन रेलवे को सीधे सहेजने वाले हर एजेंट को करना है। किसी व्यक्ति के अपने सहेजे कभी नहीं रोके जाते, न ही वे एजेंट जो अपने बदलाव समीक्षा के लिए प्रस्तावित करते हैं।",
  "railGuard.tracks": "संरक्षित ट्रैक",
  "railGuard.tracksHelp":
    "ट्रैक आईडी जिन्हें एजेंट न बदल सकते हैं न हटा सकते हैं, न उन पर स्विच जोड़, बदल या हटा सकते हैं। अल्पविराम से अलग करें; खाली: कोई नहीं।",
  "railGuard.move": "एक बार सहेजने में स्विच का अधिकतम खिसकाव, मी",
  "railGuard.moveHelp": "खाली: कोई सीमा नहीं।",
  "railGuard.cooldown": "किसी व्यक्ति के रेलवे सहेजने के बाद विराम, मिनट",
  "railGuard.cooldownHelp":
    "किसी व्यक्ति के सहेजने के बाद इतनी देर तक एजेंट रेलवे नहीं सहेज सकते। खाली: कोई विराम नहीं।",
  "railGuard.saved": "नियम सहेजे गए।",
  "railGuard.owners": "ये नियम केवल प्रोजेक्ट के स्वामी बदलते हैं।",
  "railGuard.badTracks": "ट्रैक आईडी अल्पविराम से अलग पूर्णांक हैं।",
} satisfies RailGuardMessages;
