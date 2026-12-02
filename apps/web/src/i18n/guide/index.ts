import { guideEn } from "./en";
import type { Guide } from "./types";

export type { Guide, GuideSection } from "./types";

/**
 * The guide's translations, each its own download, fetched only when the guide opens. A language without one
 * shows the English guide.
 */
const LOADERS: Record<string, (() => Promise<Guide>) | undefined> = {
  ar: async () => (await import("./ar")).guideAr,
  de: async () => (await import("./de")).guideDe,
  es: async () => (await import("./es")).guideEs,
  fr: async () => (await import("./fr")).guideFr,
  hi: async () => (await import("./hi")).guideHi,
  ja: async () => (await import("./ja")).guideJa,
  pt: async () => (await import("./pt")).guidePt,
  ru: async () => (await import("./ru")).guideRu,
  zh: async () => (await import("./zh")).guideZh,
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
