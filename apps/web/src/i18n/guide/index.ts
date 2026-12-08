import { guideEn } from "./en";
import type { Guide } from "./types";

export type { Guide, GuideSection } from "./types";

/**
 * The guide's translations, each its own download, fetched only when the guide opens. A language without one
 * shows the English guide.
 */
const LOADERS: Record<string, (() => Promise<Guide>) | undefined> = {
  am: async () => (await import("./am")).guideAm,
  ar: async () => (await import("./ar")).guideAr,
  bn: async () => (await import("./bn")).guideBn,
  de: async () => (await import("./de")).guideDe,
  es: async () => (await import("./es")).guideEs,
  fa: async () => (await import("./fa")).guideFa,
  fr: async () => (await import("./fr")).guideFr,
  ha: async () => (await import("./ha")).guideHa,
  hi: async () => (await import("./hi")).guideHi,
  id: async () => (await import("./id")).guideId,
  ig: async () => (await import("./ig")).guideIg,
  it: async () => (await import("./it")).guideIt,
  ja: async () => (await import("./ja")).guideJa,
  kk: async () => (await import("./kk")).guideKk,
  ko: async () => (await import("./ko")).guideKo,
  mr: async () => (await import("./mr")).guideMr,
  nl: async () => (await import("./nl")).guideNl,
  pl: async () => (await import("./pl")).guidePl,
  pt: async () => (await import("./pt")).guidePt,
  ru: async () => (await import("./ru")).guideRu,
  sw: async () => (await import("./sw")).guideSw,
  ta: async () => (await import("./ta")).guideTa,
  te: async () => (await import("./te")).guideTe,
  tr: async () => (await import("./tr")).guideTr,
  uk: async () => (await import("./uk")).guideUk,
  ur: async () => (await import("./ur")).guideUr,
  uz: async () => (await import("./uz")).guideUz,
  vi: async () => (await import("./vi")).guideVi,
  yo: async () => (await import("./yo")).guideYo,
  zh: async () => (await import("./zh")).guideZh,
  zu: async () => (await import("./zu")).guideZu,
};

/** Purpose: the guide in a language, or in English when it has none (or it fails to load). */
export async function loadGuide(tag: string): Promise<Guide> {
  const load = LOADERS[tag];
  if (!load) return guideEn;
  try {
    return await load();
  } catch {
    return guideEn;
  }
}

export { guideEn };
