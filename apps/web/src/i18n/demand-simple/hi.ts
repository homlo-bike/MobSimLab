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
  "dzone2.none": "अभी कोई ज़ोन नहीं: एक लाइन प्रकाशित करें।",
  "dem2.quickRun": "त्वरित रन",
  "dem2.quickDone": "{when} का त्वरित रन।",
  "dem2.quickNote":
    "{zones} बड़े ज़ोन पर त्वरित रन, मूल्यांकन के लाभों के बिना: यात्रियों का मोटा अनुमान। परियोजना की सवारी के लिए पूरा रन इस्तेमाल करें।",
  "dem2.quickTag": ", त्वरित रन",
};
