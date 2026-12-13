import type { layoutEn } from "./en";

/** te messages of the reworked project layout; see ./en.ts. */
export const layoutTe: Record<keyof typeof layoutEn, string> = {
  "layout.story": "కథ మోడ్",
  "layout.storyExit": "కథ మోడ్ నుండి నిష్క్రమించండి",
  "layout.street.create": "లైన్ సృష్టించండి",
  "layout.street.close": "లైన్ మూసివేయండి",
  "layout.rail.split": "ట్రాక్ విభజించండి",
  "layout.rail.join": "ట్రాక్‌లను కలపండి",
  "layout.rail.selectFirst": "Select a track first",
  "layout.rail.hint.split": "ఎంచుకున్న ట్రాక్‌ను రెండుగా కోయాల్సిన చోట క్లిక్ చేయండి.",
  "layout.rail.joined": "ట్రాక్‌లు ట్రాక్ {a}గా కలపబడ్డాయి.",
  "layout.rail.changeoverOnEnd": "సిస్టమ్ మార్పు ట్రాక్ చివరలో ఉంటుంది: ఒక ట్రాక్ చివరను క్లిక్ చేయండి.",
  "layout.setup.latchHint":
    "వీధులు లేదా కూడళ్లను ఎంచుకోవడానికి వాటిపై క్లిక్ చేయండి; తీసివేయడానికి మళ్లీ క్లిక్ చేయండి.",
  "layout.reg.searchButton": "శోధించండి",
  "layout.reg.searching": "“{query}” కోసం శోధిస్తోంది…",
  "layout.acc.osmTitle": "OpenStreetMap నుండి స్థలాలు",
  "layout.acc.osmHint": "ఏ రకమైన స్థలాలు అవకాశాలుగా లెక్కించాలో ఎంచుకోండి.",
  "layout.acc.pointsTitle": "మ్యాప్‌పై మీ పాయింట్లు",
  "layout.acc.pointsHint":
    "మ్యాప్ డేటాలో లేని స్థలాలను, ఉదా. క్లినిక్, పాఠశాల లేదా పెద్ద యజమాని, వాటి రకంతో జోడించండి.",
  "layout.acc.addPoint": "గమ్య పాయింట్ జోడించండి",
  "layout.acc.placing": "స్థలం ఉన్న చోట మ్యాప్‌పై క్లిక్ చేయండి (ఆపడానికి Esc)",
  "layout.acc.newPoint": "కొత్త గమ్య పాయింట్",
  "layout.acc.category": "రకం",
  "layout.acc.description": "వివరణ",
  "layout.acc.savePoint": "పాయింట్ జోడించండి",
  "layout.acc.removePoint": "{name} తీసివేయండి",
  "layout.acc.cat.health": "ఆరోగ్యం",
  "layout.acc.cat.education": "విద్య",
  "layout.acc.cat.work": "పని",
  "layout.acc.cat.shopping": "షాపింగ్",
  "layout.acc.cat.leisure": "వినోదం",
  "layout.acc.cat.other": "ఇతర",
};
