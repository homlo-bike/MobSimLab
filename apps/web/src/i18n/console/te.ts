import type { ConsoleMessages } from "./en";

/** Messages of the message console's logs and calculation lines (te). */
export const consoleTe = {
  "console.tag.log": "లాగ్",
  "console.tag.serverLog": "సర్వర్",
  "console.tag.webLog": "వెబ్ యాప్",
  "console.resize": "కన్సోల్ ఎత్తు మార్చడానికి లాగండి",
  "settings.consoleLogs": "కన్సోల్‌లో లాగ్‌లు చూపించు",
  "settings.consoleLogs.about": "సమస్యను కనుగొనడానికి సర్వర్ మరియు ఈ వెబ్ యాప్ లాగ్ పంక్తులు",
  "settings.webLogLevel": "వెబ్ యాప్ లాగ్ స్థాయి",
  "settings.serverLogLevel.adminOnly":
    "సర్వర్ తన లాగ్ స్థాయి నుండి పంక్తులు రాస్తుంది. నిర్వాహకుడు మాత్రమే దాన్ని మార్చగలరు.",
  "console.source.calculations": "గణనలు",
  "console.run.capacity": "సామర్థ్య పరీక్ష",
  "console.run.sweep": "సెట్టింగ్‌ల శ్రేణి",
  "console.run.road": "రహదారి సిమ్యులేషన్",
  "console.run.calendar": "క్యాలెండర్ రన్",
  "console.run.demand": "డిమాండ్ మోడల్",
  "console.run.queued": "{job} సర్వర్ కోసం వేచి ఉంది.",
  "console.run.running": "{job} సర్వర్‌లో ప్రారంభమైంది.",
  "console.run.progress": "{job}: {percent}% పూర్తైంది.",
  "console.run.ready": "{job} సిద్ధంగా ఉంది.",
  "console.run.cancelled": "{job} రద్దు చేయబడింది.",
  "console.run.deleted": "{job} తొలగించబడింది.",
  "console.calc.step": "{job}: {step}…",
} satisfies ConsoleMessages;
