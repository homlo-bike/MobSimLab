import { guideEn } from "./en";
import type { Guide } from "./types";

export type { Guide, GuideSection } from "./types";

/**
 * The guide's translations, each its own download, fetched only when the guide opens. A language without one
 * shows the English guide.
 */
const LOADERS: Record<string, (() => Promise<Guide>) | undefined> = {};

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
