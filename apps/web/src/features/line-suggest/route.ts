/** Accepted draft lines routed on the streets before they join the project, as the street line tool would. */
import { activeLanguage } from "../../i18n/i18n";
import { lineTiles, type SavedStreetLine } from "../street-lines/saved";
import type { EngineLoader, TileFetcher } from "../street-lines/types";

/** Tiles fetched at once. */
const FETCHES = 4;

/**
 * Purpose: a line with its route worked out on the streets around its stops: the tiles under it are loaded
 * into a street engine of its own, the stops placed in order, and the engine's route kept. The line keeps no
 * route fingerprint, so the street line tool works it out again with the project's street setups, delays and
 * depot when it is opened. Output: the line, unchanged when its streets or the engine fail.
 */
export async function routeDraft(
  line: SavedStreetLine,
  loadEngine: EngineLoader,
  fetchTile: TileFetcher,
): Promise<SavedStreetLine> {
  const e = await loadEngine();
  try {
    e.setLanguage?.(activeLanguage());
    const tiles = lineTiles(line).map((k) => k.split("/").map(Number) as [number, number]);
    const xml: string[] = [];
    let next = 0;
    const worker = async () => {
      while (next < tiles.length) {
        const [x, y] = tiles[next++]!;
        xml.push(await fetchTile(x, y));
      }
    };
    await Promise.all(Array.from({ length: Math.min(FETCHES, tiles.length) }, worker));
    for (const t of xml) e.addOsm(t);
    e.rebuild();
    e.setSettings(line.profile, { ...e.defaultRules(), ...line.rules });
    line.points.forEach((p, i) => e.insertPoint(i, p.lonlat, p.kind));
    const view = e.view();
    return view.points.length === line.points.length ? { ...line, view } : line;
  } finally {
    e.dispose();
  }
}
