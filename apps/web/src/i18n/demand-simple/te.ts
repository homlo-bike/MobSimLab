import type { demandSimpleEn } from "./en";

/** te messages of the simplified demand model; see ./en.ts. */
export const demandSimpleTe: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "సారాంశం",
  "dem2.riders": "ప్రయాణికులు",
  "dem2.people": "జనాభా",
  "dem2.jobs": "ఉద్యోగాలు",
  "dem2.trips": "పనిదిన ప్రయాణాలు",
  "dem2.quick": "త్వరిత అంచనా",
  "dem2.fromRegions": "{count} జోన్లు మీ ప్రాంతాల సంఖ్యలను వాడుతున్నాయి.",
  "dzone2.none": "ఇంకా జోన్లు లేవు: ఒక లైన్‌ను ప్రచురించండి.",
  "dem2.quickRun": "త్వరిత రన్",
  "dem2.quickDone": "{when} త్వరిత రన్.",
  "dem2.quickNote":
    "{zones} పెద్ద జోన్లపై త్వరిత రన్, మూల్యాంకన ప్రయోజనాలు లేకుండా: ప్రయాణికుల స్థూల అంచనా. ప్రాజెక్ట్ ప్రయాణికుల కోసం పూర్తి రన్ ఉపయోగించండి.",
  "dem2.quickTag": ", త్వరిత రన్",
};
