import type { demandSimpleEn } from "./en";

/** ta messages of the simplified demand model; see ./en.ts. */
export const demandSimpleTa: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "சுருக்கம்",
  "dem2.riders": "பயணிகள்",
  "dem2.people": "மக்கள்",
  "dem2.jobs": "வேலைகள்",
  "dem2.trips": "வேலைநாள் பயணங்கள்",
  "dem2.quick": "விரைவு மதிப்பீடு",
  "dem2.fromRegions": "{count} மண்டலங்கள் உங்கள் பகுதி எண்களைப் பயன்படுத்துகின்றன.",
  "dzone2.none": "இன்னும் மண்டலங்கள் இல்லை: ஒரு வழித்தடத்தை வெளியிடுங்கள்.",
  "dem2.quickRun": "விரைவு ஓட்டம்",
  "dem2.quickDone": "{when} விரைவு ஓட்டம்.",
  "dem2.quickNote":
    "{zones} பெரிய மண்டலங்களில் விரைவு ஓட்டம், மதிப்பீட்டின் நன்மைகள் இல்லாமல்: பயணிகளின் தோராயமான அளவு. திட்டத்தின் பயணிகளுக்கு முழு ஓட்டத்தைப் பயன்படுத்தவும்.",
  "dem2.quickTag": ", விரைவு ஓட்டம்",
};
