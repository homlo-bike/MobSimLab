import type { demandSimpleEn } from "./en";

/** mr messages of the simplified demand model; see ./en.ts. */
export const demandSimpleMr: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "सारांश",
  "dem2.riders": "प्रवासी",
  "dem2.people": "लोकसंख्या",
  "dem2.jobs": "नोकऱ्या",
  "dem2.trips": "कामाच्या दिवशी प्रवास",
  "dem2.quick": "झटपट अंदाज",
  "dem2.fromRegions": "{count} झोन तुमच्या प्रदेशांचे आकडे वापरतात.",
  "dzone2.none": "अजून झोन नाहीत: एक लाइन प्रकाशित करा.",
  "dem2.quickRun": "झटपट रन",
  "dem2.quickDone": "{when} चा झटपट रन.",
  "dem2.quickNote":
    "{zones} मोठ्या झोनवर झटपट रन, मूल्यांकनाच्या लाभांशिवाय: प्रवाशांचा ढोबळ अंदाज. प्रकल्पाच्या प्रवासीसंख्येसाठी पूर्ण रन वापरा.",
  "dem2.quickTag": ", झटपट रन",
};
