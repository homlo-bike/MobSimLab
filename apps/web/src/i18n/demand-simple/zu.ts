import type { demandSimpleEn } from "./en";

/** zu messages of the simplified demand model; see ./en.ts. */
export const demandSimpleZu: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "Isifinyezo",
  "dem2.riders": "Abagibeli",
  "dem2.people": "Abantu",
  "dem2.jobs": "Imisebenzi",
  "dem2.trips": "Uhambo ngosuku lomsebenzi",
  "dem2.quick": "Isilinganiso esisheshayo",
  "dem2.fromRegions": "Izindawo ezingu-{count} zisebenzisa izinombolo zezifunda zakho.",
  "dzone2.none": "Azikho izindawo okwamanje: shicilela umzila.",
  "dem2.quickRun": "Ukusebenza okusheshayo",
  "dem2.quickDone": "Ukusebenza okusheshayo {when}.",
  "dem2.quickNote":
    "Ukusebenza okusheshayo ezindaweni ezinkulu ezingu-{zones}, ngaphandle kwezinzuzo zokuhlola: isilinganiso esilinganiselwe sabagibeli. Sebenzisa ukusebenza okuphelele kubagibeli bephrojekthi.",
  "dem2.quickTag": ", ukusebenza okusheshayo",
};
