import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (hi). */
export const agentExtrasHi = {
  "agentx.settings": "सेटिंग्स",
  "agentx.projects": "प्रोजेक्ट",
  "agentx.accessHelp":
    "यह एजेंट आपके प्रोजेक्ट में क्या कर सकता है। इसे कभी आपकी अपनी भूमिका से अधिक नहीं मिलता। केवल पढ़ना: पढ़ता है, पर कुछ नहीं बदलता और कोई रन शुरू नहीं करता। छिपा हुआ: प्रोजेक्ट नहीं देखता। एजेंट जो प्रोजेक्ट खुद बनाता है, वे उसके लिए खुले रहते हैं।",
  "agentx.default": "अन्य प्रोजेक्ट",
  "agentx.access.write": "उपयोग और बदलाव",
  "agentx.access.read": "केवल पढ़ना",
  "agentx.access.none": "छिपा हुआ",
  "agentx.addProject": "प्रोजेक्ट चुनें",
  "agentx.add": "जोड़ें",
  "agentx.remove": "हटाएँ",
  "agentx.limits": "दैनिक सीमाएँ",
  "agentx.runsPerDay": "प्रति दिन रन",
  "agentx.computePerDay": "प्रति दिन वर्कर मिनट",
  "agentx.noLimit": "कोई सीमा नहीं",
  "agentx.used": "पिछले 24 घंटों में: {runs} रन, {minutes} वर्कर मिनट।",
  "agentx.save": "सहेजें",
  "agentx.saved": "सहेजा गया।",
  "agentx.access.propose": "बदलाव सुझाएँ",
  "agentx.proposeHelp":
    "बदलाव सुझाएँ: एजेंट प्रोजेक्ट के सहेजे गए हिस्सों में जो बदलता है, वह एक सुझाव के रूप में रुकता है जिसे आप स्वीकार या अस्वीकार करते हैं। अन्य बदलाव अस्वीकार होते हैं।",
  "agentx.changes": "बदलाव",
  "agentx.noChanges": "इस एजेंट ने पिछले 30 दिनों में कुछ नहीं बदला।",
  "agentx.session": "{project}, {from} से {to} तक",
  "agentx.sessionParts": "बदला गया: {parts}",
  "agentx.undo": "पूर्ववत करें",
  "agentx.undone": "पूर्ववत किया गया",
  "agentx.undoConflict":
    "किसी ने एजेंट के बाद {parts} सहेजा। फिर भी पूर्ववत करने से वे बाद के बदलाव भी बदल जाते हैं।",
  "agentx.undoAnyway": "फिर भी पूर्ववत करें",
  "agentx.undoDone": "पूर्ववत: {parts}।",
  "agentx.proposals": "एजेंटों के सुझाव",
  "agentx.proposal": "{client} {project} में बदलाव सुझाता है",
  "agentx.more": "और बदलाव जो नहीं दिखाए गए: {count}",
  "agentx.partConflict": "एजेंट के यहाँ से शुरू करने के बाद किसी ने इसे सहेजा।",
  "agentx.accept": "स्वीकार करें",
  "agentx.reject": "अस्वीकार करें",
  "agentx.acceptConflict":
    "एजेंट के शुरू करने के बाद किसी ने {parts} सहेजा। फिर भी स्वीकार करने से वे बदलाव बदल जाते हैं।",
  "agentx.acceptAnyway": "फिर भी स्वीकार करें",
  "agentx.acceptDone": "सहेजा गया: {parts}।",
  "agentx.rejected": "अस्वीकार किया गया। कुछ नहीं सहेजा गया।",
  "agentx.op.added": "जोड़ा गया",
  "agentx.op.removed": "हटाया गया",
  "agentx.teams": "एजेंट चैट में टीमें",
  "agentx.teamsHelp":
    "इस एजेंट के टीम नाम, अल्पविराम से अलग, जैसे tram या depots। एजेंट चैट में @tram लिखने से उस टीम के हर एजेंट का उल्लेख होता है।",
} satisfies AgentExtrasMessages;
