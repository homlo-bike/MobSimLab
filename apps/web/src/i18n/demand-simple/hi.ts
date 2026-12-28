import type { demandSimpleEn } from "./en";

/** hi messages of the simplified demand model; see ./en.ts. */
export const demandSimpleHi: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "सारांश",
  "dem2.riders": "यात्री",
  "dem2.people": "आबादी",
  "dem2.jobs": "नौकरियाँ",
  "dem2.trips": "कार्यदिवस यात्राएँ",
  "dem2.quick": "त्वरित अनुमान",
  "dem2.fromRegions": "{count} ज़ोन आपके क्षेत्रों के आँकड़े लेते हैं।",
  "dzone2.none": "अभी कोई ज़ोन नहीं: लाइनें Sim Lab में चलाएँ।",
};
