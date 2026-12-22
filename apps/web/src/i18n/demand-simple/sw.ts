import type { demandSimpleEn } from "./en";

/** sw messages of the simplified demand model; see ./en.ts. */
export const demandSimpleSw: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "Muhtasari",
  "dem2.riders": "Abiria",
  "dem2.people": "Watu",
  "dem2.jobs": "Ajira",
  "dem2.trips": "Safari kwa siku ya kazi",
  "dem2.quick": "Makadirio ya haraka",
  "dem2.fromRegions": "Kanda {count} zinatumia namba za maeneo yako.",
  "dzone2.none": "Bado hakuna kanda: chapisha njia.",
  "dem2.quickRun": "Endesha haraka",
  "dem2.quickDone": "Iliendeshwa haraka {when}.",
  "dem2.quickNote":
    "Uendeshaji wa haraka kwenye kanda {zones} kubwa zaidi, bila manufaa ya tathmini: makadirio ya jumla ya abiria. Tumia uendeshaji kamili kwa abiria wa mradi.",
  "dem2.quickTag": ", endesha haraka",
};
