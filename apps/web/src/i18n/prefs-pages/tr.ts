import type { prefsPagesEn } from "./en";

/** tr messages of Project preferences pages; see ./en.ts. */
export const prefsPagesTr: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "İçe ve dışa aktarma",
  "prefs.spareTitle": "Yedek araçlar",
  "prefs.spareIntro":
    "Zirve saatte hizmette olanlara ek olarak yedekte tutulan araçlar, bunların payı olarak, her tür için. Tablolar → Tarifeler'deki filo bunları sayar.",
  "tt.tbl.blocksText":
    "Her blok bir aracın (demiryolunda bir trenin) günüdür: depodan çıkışı, her uçta bekleme süresiyle art arda seferleri ve depoya dönüşü. Filo, blok başına bir araç artı proje tercihlerinde belirlenen yedek araçlardır.",
  "ben.variablesShow": "Değişkenleri göster",
  "ben.variablesTitle": "Formüllerin değişkenleri",
};
