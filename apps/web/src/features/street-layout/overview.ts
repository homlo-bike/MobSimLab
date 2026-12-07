import { withProject } from "../../geodata/projectData";
import { tNow } from "../../i18n/i18n";

/**
 * Loads the streets of a box at once (the project's OpenStreetMap import, read from the database), as OSM XML;
 * `null` when the import does not hold the box, or the project has none: the street tiles are read then.
 */
export type OverviewFetcher = (box: [number, number, number, number]) => Promise<string | null>;

/** Boxes are snapped outwards to this grid, so small moves of the map reuse the box loaded. */
export const OVERVIEW_GRID_DEG = 0.05;

/** Purpose: a box snapped outwards to the overview grid, rounded so it makes a stable key. */
export function snapBox([w, s, e, n]: [number, number, number, number]): [number, number, number, number] {
  const g = OVERVIEW_GRID_DEG;
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return [
    r(Math.floor(w / g) * g),
    r(Math.floor(s / g) * g),
    r(Math.ceil(e / g) * g),
    r(Math.ceil(n / g) * g),
  ];
}

/** At most this many grid squares are read for one view (zoom 13 on a large screen needs about 20). */
export const MAX_OVERVIEW_CELLS = 64;

/**
 * Purpose: the squares of the overview grid that cover a view, nearest to its centre first, each a box that makes a
 * stable key. Read square by square, a dense city never comes as one huge answer, and streets show as each square
 * arrives.
 */
export function overviewCells(view: [number, number, number, number]): [number, number, number, number][] {
  const g = OVERVIEW_GRID_DEG;
  const [w, s, e, n] = snapBox(view);
  const r = (v: number) => Math.round(v * 1000) / 1000;
  const cx = (view[0] + view[2]) / 2;
  const cy = (view[1] + view[3]) / 2;
  const out: [number, number, number, number][] = [];
  for (let x = w; x < e - g / 2; x += g)
    for (let y = s; y < n - g / 2; y += g) out.push([r(x), r(y), r(x + g), r(y + g)]);
  const d = (c: readonly number[]) => Math.hypot((c[0]! + c[2]!) / 2 - cx, (c[1]! + c[3]!) / 2 - cy);
  return out.sort((a, b) => d(a) - d(b)).slice(0, MAX_OVERVIEW_CELLS);
}

/** Purpose: fetch the streets of a box from the API (`/api/street-network/street-overview`). */
export const fetchStreetOverview: OverviewFetcher = async (box) => {
  const url = withProject(`/api/street-network/street-overview?bbox=${box.join(",")}`);
  // Outside a project there is no import to read.
  if (!url.includes("project=")) return null;
  const res = await fetch(url, { credentials: "same-origin" });
  if (res.status === 204 || res.status === 404) return null;
  if (res.status === 401) throw new Error(tNow("street.osmUnauthorised"));
  if (!res.ok) throw new Error(tNow("street.osmUnavailable"));
  return res.text();
};
