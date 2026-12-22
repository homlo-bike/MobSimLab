import { simlabEn } from "./en";

/** te messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabTe: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "మొత్తం వ్యవస్థను లేదా ఒక కాలాన్ని సర్వర్‌లో నడపండి. కన్సోల్ ప్రతి దశను నడుస్తున్నప్పుడు చూపిస్తుంది.",
  "simlab.full": "పూర్తి సిమ్యులేషన్",
  "simlab.period": "ఒక కాలం",
  "simlab.check.capacity": "గరిష్ఠ సామర్థ్యాన్ని కనుగొను",
  "simlab.check.ridership": "ప్రయాణికుల అంచనాలు",
  "simlab.check.peaks": "రోడ్డు గరిష్ఠాలను సిమ్యులేట్ చేయి",
  "simlab.check.conflicts": "వాహనాల ఘర్షణలను లెక్కించు",
  "simlab.run": "సిమ్యులేషన్ నడపండి",
  "simlab.noLines": "ముందు మార్గాలను జోడించండి",
  "simlab.journeyFirst": "ముందు పూర్తి సిమ్యులేషన్ నడపండి.",
  "simlab.step": "దశ {n} / {total}: {step}",
  "simlab.step.calendar": "రోజు సంఖ్యలు",
  "simlab.step.movement": "కదలిక, {day}",
  "simlab.step.capacity": "సామర్థ్యం, {period}",
  "simlab.step.road": "రోడ్డు గరిష్ఠం, {peak}",
  "simlab.step.ridership": "ప్రయాణికుల సంఖ్య",
  "simlab.ridership.full": "రోజుకు {trips} ప్రయాణాలు, వాటిలో {transit} ప్రజా రవాణాలో ({zones} జోన్లు).",
  "simlab.ridership.quick":
    "త్వరిత అంచనా: రోజుకు {trips} ప్రయాణాలు, వాటిలో {transit} ప్రజా రవాణాలో ({zones} జోన్లు, వేగం కోసం కలిపినవి).",
  "simlab.ridership.note": "ప్రయాణికుల సంఖ్య మోడల్ కాలేదు: {note}.",
  "simlab.done": "సిమ్యులేషన్ పూర్తైంది.",
  "simlab.paused": "సిమ్యులేషన్ పాజ్ అయింది.",
  "simlab.stopped": "సిమ్యులేషన్ ఆగింది.",
  "simlab.pause": "పాజ్",
  "simlab.resume": "కొనసాగించు",
  "simlab.saved": "సేవ్ చేసిన సిమ్యులేషన్లు",
  "simlab.none": "సేవ్ చేసిన సిమ్యులేషన్లు ఇంకా లేవు.",
  "simlab.status.paused": "పాజ్ అయింది",
  "simlab.stopFirst": "ముందు ఆపండి",
  "simlab.replay": "రీప్లే",
  "simlab.day": "రోజు",
  "simlab.time": "సమయం",
  "simlab.prefs.title": "సిమ్యులేషన్",
};
