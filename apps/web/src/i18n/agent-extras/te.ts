import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (te). */
export const agentExtrasTe = {
  "agentx.settings": "సెట్టింగ్‌లు",
  "agentx.projects": "ప్రాజెక్టులు",
  "agentx.accessHelp":
    "ఈ ఏజెంట్ మీ ప్రాజెక్టులలో ఏమి చేయవచ్చు. దీనికి ఎప్పుడూ మీ స్వంత పాత్ర కంటే ఎక్కువ రాదు. చదవడం మాత్రమే: చదువుతుంది, కానీ ఏదీ మార్చదు, ఏ రన్ ప్రారంభించదు. దాచబడింది: ప్రాజెక్టును చూడదు. ఏజెంట్ స్వయంగా చేసే ప్రాజెక్టులు దానికి తెరిచే ఉంటాయి.",
  "agentx.default": "ఇతర ప్రాజెక్టులు",
  "agentx.access.write": "వాడటం మరియు మార్చటం",
  "agentx.access.read": "చదవడం మాత్రమే",
  "agentx.access.none": "దాచబడింది",
  "agentx.addProject": "ఒక ప్రాజెక్టును ఎంచుకోండి",
  "agentx.add": "జోడించు",
  "agentx.remove": "తీసివేయి",
  "agentx.limits": "రోజువారీ పరిమితులు",
  "agentx.runsPerDay": "రోజుకు రన్‌లు",
  "agentx.computePerDay": "రోజుకు వర్కర్ నిమిషాలు",
  "agentx.noLimit": "పరిమితి లేదు",
  "agentx.used": "గత 24 గంటల్లో: {runs} రన్‌లు, {minutes} వర్కర్ నిమిషాలు.",
  "agentx.save": "సేవ్ చేయి",
  "agentx.saved": "సేవ్ అయింది.",
  "agentx.access.propose": "మార్పులను ప్రతిపాదించు",
  "agentx.proposeHelp":
    "మార్పులను ప్రతిపాదించు: ప్రాజెక్టు సేవ్ చేసిన భాగాలలో ఏజెంట్ మార్చేది, మీరు అంగీకరించడానికి లేదా తిరస్కరించడానికి ప్రతిపాదనగా వేచి ఉంటుంది. ఇతర మార్పులు తిరస్కరించబడతాయి.",
  "agentx.changes": "మార్పులు",
  "agentx.noChanges": "గత 30 రోజుల్లో ఈ ఏజెంట్ ఏదీ మార్చలేదు.",
  "agentx.session": "{project}, {from} నుండి {to} వరకు",
  "agentx.sessionParts": "మార్చినవి: {parts}",
  "agentx.undo": "రద్దు చేయి",
  "agentx.undone": "రద్దు చేయబడింది",
  "agentx.undoConflict":
    "ఏజెంట్ తర్వాత ఎవరో {parts} సేవ్ చేశారు. అయినా రద్దు చేస్తే ఆ తర్వాతి మార్పులు కూడా మారిపోతాయి.",
  "agentx.undoAnyway": "అయినా రద్దు చేయి",
  "agentx.undoDone": "రద్దు చేయబడింది: {parts}.",
  "agentx.proposals": "ఏజెంట్ల ప్రతిపాదనలు",
  "agentx.proposal": "{client} {project}లో మార్పులను ప్రతిపాదిస్తోంది",
  "agentx.more": "చూపని ఇంకా మార్పులు: {count}",
  "agentx.partConflict": "ఏజెంట్ దీని నుండి మొదలుపెట్టిన తర్వాత ఎవరో దీన్ని సేవ్ చేశారు.",
  "agentx.accept": "అంగీకరించు",
  "agentx.reject": "తిరస్కరించు",
  "agentx.acceptConflict":
    "ఏజెంట్ మొదలుపెట్టిన తర్వాత ఎవరో {parts} సేవ్ చేశారు. అయినా అంగీకరిస్తే ఆ మార్పులు మారిపోతాయి.",
  "agentx.acceptAnyway": "అయినా అంగీకరించు",
  "agentx.acceptDone": "సేవ్ అయింది: {parts}.",
  "agentx.rejected": "తిరస్కరించబడింది. ఏదీ సేవ్ కాలేదు.",
  "agentx.op.added": "జోడించబడింది",
  "agentx.op.removed": "తీసివేయబడింది",
  "agentx.teams": "ఏజెంట్ చాట్‌లో బృందాలు",
  "agentx.teamsHelp":
    "ఈ ఏజెంట్ బృంద పేర్లు, కామాలతో వేరు చేసి, ఉదా. tram లేదా depots. ఏజెంట్ చాట్‌లో @tram అని రాస్తే ఆ బృందంలోని ప్రతి ఏజెంట్ ప్రస్తావించబడతారు.",
} satisfies AgentExtrasMessages;
