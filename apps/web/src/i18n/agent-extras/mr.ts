import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (mr). */
export const agentExtrasMr = {
  "agentx.settings": "सेटिंग्ज",
  "agentx.projects": "प्रकल्प",
  "agentx.accessHelp":
    "हा एजंट तुमच्या प्रकल्पांमध्ये काय करू शकतो. त्याला कधीही तुमच्या स्वतःच्या भूमिकेपेक्षा जास्त मिळत नाही. फक्त वाचन: वाचतो, पण काहीही बदलत नाही आणि कोणताही रन सुरू करत नाही. लपवलेला: प्रकल्प दिसत नाही. एजंटने स्वतः बनवलेले प्रकल्प त्याच्यासाठी खुले राहतात.",
  "agentx.default": "इतर प्रकल्प",
  "agentx.access.write": "वापर आणि बदल",
  "agentx.access.read": "फक्त वाचन",
  "agentx.access.none": "लपवलेला",
  "agentx.addProject": "प्रकल्प निवडा",
  "agentx.add": "जोडा",
  "agentx.remove": "काढा",
  "agentx.limits": "दैनिक मर्यादा",
  "agentx.runsPerDay": "दररोज रन",
  "agentx.computePerDay": "दररोज वर्कर मिनिटे",
  "agentx.noLimit": "मर्यादा नाही",
  "agentx.used": "मागील 24 तासांत: {runs} रन, {minutes} वर्कर मिनिटे.",
  "agentx.save": "जतन करा",
  "agentx.saved": "जतन केले.",
  "agentx.access.propose": "बदल सुचवा",
  "agentx.proposeHelp":
    "बदल सुचवा: एजंट प्रकल्पाच्या जतन केलेल्या भागांमध्ये जे बदलतो ते तुम्ही स्वीकारा किंवा नाकारा अशा प्रस्तावाच्या रूपात थांबते. इतर बदल नाकारले जातात.",
  "agentx.changes": "बदल",
  "agentx.noChanges": "या एजंटने मागील 30 दिवसांत काहीही बदलले नाही.",
  "agentx.session": "{project}, {from} ते {to}",
  "agentx.sessionParts": "बदलले: {parts}",
  "agentx.undo": "पूर्ववत करा",
  "agentx.undone": "पूर्ववत केले",
  "agentx.undoConflict":
    "एजंटनंतर कोणीतरी {parts} जतन केले. तरीही पूर्ववत केल्यास ते नंतरचे बदलही बदलले जातात.",
  "agentx.undoAnyway": "तरीही पूर्ववत करा",
  "agentx.undoDone": "पूर्ववत: {parts}.",
  "agentx.proposals": "एजंटांचे प्रस्ताव",
  "agentx.proposal": "{client} {project} मध्ये बदल सुचवतो",
  "agentx.more": "न दाखवलेले आणखी बदल: {count}",
  "agentx.partConflict": "एजंटने येथून सुरुवात केल्यानंतर कोणीतरी हे जतन केले.",
  "agentx.accept": "स्वीकारा",
  "agentx.reject": "नाकारा",
  "agentx.acceptConflict":
    "एजंटने सुरुवात केल्यानंतर कोणीतरी {parts} जतन केले. तरीही स्वीकारल्यास ते बदल बदलले जातात.",
  "agentx.acceptAnyway": "तरीही स्वीकारा",
  "agentx.acceptDone": "जतन केले: {parts}.",
  "agentx.rejected": "नाकारले. काहीही जतन झाले नाही.",
  "agentx.op.added": "जोडले",
  "agentx.op.removed": "काढले",
  "agentx.teams": "एजंट चॅटमधील टीम",
  "agentx.teamsHelp":
    "या एजंटची टीम नावे, स्वल्पविरामाने वेगळी, जसे tram किंवा depots. एजंट चॅटमध्ये @tram लिहिल्यास त्या टीममधील प्रत्येक एजंटचा उल्लेख होतो.",
} satisfies AgentExtrasMessages;
