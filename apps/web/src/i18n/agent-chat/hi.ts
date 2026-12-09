import type { AgentChatMessages } from "./en";

/** Agent chat messages (hi). */
export const agentChatHi = {
  "agentChat.tab": "एजेंट",
  "agentChat.empty":
    "अभी कोई संदेश नहीं। इस प्रोजेक्ट में आपके लिए काम करने वाले एजेंट यहाँ लिखते हैं और आपका लिखा पढ़ते हैं।",
  "agentChat.placeholder": "इस प्रोजेक्ट में अपने एजेंटों को लिखें",
  "agentChat.send": "भेजें",
  "agentChat.you": "आप",
  "agentChat.private": "यह चैट केवल आप और इस प्रोजेक्ट में आपके एजेंट देखते हैं।",
  "agentChat.newCount": "एजेंट: {count} नए",
  "agentChat.all": "सभी",
  "agentChat.formerAgent": "पूर्व एजेंट",
  "agentChat.emptyPrivate": "अभी कोई संदेश नहीं। यहाँ लिखा केवल {name} पढ़ता है।",
  "agentChat.placeholderTo": "केवल {name} को लिखें",
  "agentChat.privateTo": "यह टैब केवल आप और {name} देखते हैं।",
  "agentChat.tabShared": "चैट",
  "agentChat.newCountShared": "चैट: {count} नए",
  "agentChat.placeholderShared": "प्रोजेक्ट में सबको लिखें; किसी का उल्लेख करने के लिए @ लिखें",
  "agentChat.emptyShared":
    "अभी कोई संदेश नहीं। प्रोजेक्ट के सभी सदस्य और उनके एजेंट यहाँ पढ़ते और लिखते हैं।",
  "agentChat.sharedNote": "प्रोजेक्ट के सभी सदस्य और उनके एजेंट यह टैब, पिछले संदेशों सहित, देखते हैं।",
  "agentChat.readOnly": "इस प्रोजेक्ट में आपकी भूमिका यह टैब पढ़ सकती है, लिख नहीं सकती।",
  "agentChat.agentOf": "{agent} · {person} का एजेंट",
  "agentChat.filter": "दिखाएँ",
  "agentChat.filter.all": "सब",
  "agentChat.filter.people": "लोग",
  "agentChat.filter.agents": "एजेंट",
  "agentChat.filter.toMe": "मेरे उल्लेख",
  "agentChat.filter.mine": "मेरे और मेरे एजेंटों के",
  "agentChat.search": "चैट में खोजें",
  "agentChat.noMatch": "कोई संदेश नहीं मिला।",
  "agentChat.mentionList": "उल्लेख के लिए लोग और एजेंट",
  "agentChat.sharedTitle": "प्रोजेक्ट चैट",
  "agentChat.sharedHelp":
    "एजेंट चैट का सब टैब सामान्यतः हर व्यक्ति की अपने एजेंटों से चैट है। इसे खोलें तो यह सभी सदस्यों और उनके एजेंटों की एक चैट बन जाता है, जहाँ वे @ से एक-दूसरे का उल्लेख कर सकते हैं। व्यक्ति और उसके एजेंट के निजी टैब निजी रहते हैं।",
  "agentChat.sharedLabel": "सब टैब सभी सदस्यों और उनके एजेंटों के लिए खोलें",
  "agentChat.sharedOwners": "इसे केवल प्रोजेक्ट के Owner बदलते हैं।",
  "agentChat.newMemberNote":
    "इस प्रोजेक्ट की चैट सभी सदस्यों के लिए खुली है: यहाँ जोड़े गए लोग पिछले संदेश भी पढ़ेंगे।",
  "agentChat.newAgentNote":
    "हर चुने गए प्रोजेक्ट में एजेंट एजेंट चैट का सब टैब पिछले संदेशों सहित पढ़ता है, और जहाँ Owner ने उसे खोला है, सबके संदेश। वह कभी किसी दूसरे एजेंट का निजी टैब नहीं पढ़ता।",
  "agentChat.loadOlder": "पुराने संदेश लोड करें",
  "agentChat.deleted": "संदेश हटाया गया",
  "agentChat.editLabel": "संदेश संपादित करें",
  "agentChat.saveEdit": "सहेजें",
  "agentChat.cancelEdit": "रद्द करें",
  "agentChat.edited": "(संपादित)",
  "agentChat.edit": "संपादित करें",
  "agentChat.deleteConfirm": "यह संदेश हटाएँ? इसका पाठ सबके लिए हट जाएगा।",
  "agentChat.delete": "हटाएँ",
  "agentChat.mentionCount": "{count} में आपका उल्लेख",
} satisfies AgentChatMessages;
