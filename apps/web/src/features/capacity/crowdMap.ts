/**
 * Crowding by link on the map (Simulator → Test the system): each link between two stops of a line in its
 * busiest hour, coloured by how full the vehicles are (riders over places), green up to 80 %, amber up to
 * 100 %, red above (the same tones as the line card's passengers). Links are drawn along the tracks or the
 * routed street where that is known, else straight between the stops; both directions of a link show the
 * fuller one.
 */
import type { GeoJSONSource, GeoJSONSourceSpecification, Map as MapLibreMap } from "maplibre-gl";
import { railLonLat } from "../area/outside";
import { trackPath } from "../journey-planner/rides";
import type { Network } from "../railways/types";
import type { SavedStreetLine } from "../street-lines/saved";
import type { LonLat } from "../street-lines/types";
import type { LineLoad } from "./loads";
import { stopName } from "./streetRun";

const SOURCE = "capacity-crowding";
const LAYERS = [`${SOURCE}-line`, `${SOURCE}-label`] as const;

/** One link to draw. */
export interface CrowdLink {
  line: string;
  from: LonLat;
  to: LonLat;
  /** The way between the two stops, `from` first; absent: straight. */
  path?: LonLat[];
  /** riders / places in the line's busiest hour (Infinity: riders but no vehicle). */
  occupancy: number;
}

/** Stop positions by stop name, for each line key (`rail:<id>` / `street:<index>`). */
export type StopPlaces = Record<string, Map<string, LonLat>>;

/**
 * Purpose: where each line's stops are: rail stations from the drawing (local metres round its origin),
 * street stops from their points. Keys as the loads' (`rail:<id>` for every rail line shares the stations).
 */
export function stopPlaces(
  railway: Network | null | undefined,
  railKeys: readonly string[],
  streets: readonly { line: SavedStreetLine; index: number }[],
): StopPlaces {
  const out: StopPlaces = {};
  if (railway) {
    const st = new Map(railway.stations.map((s) => [s.name, railLonLat(railway.origin, s.x, s.y)]));
    for (const k of railKeys) out[k] = st;
  }
  for (const { line, index } of streets) {
    const m = new Map<string, LonLat>();
    for (const p of line.view.points) if (p.kind !== "via") m.set(stopName(p), p.lonlat);
    out[`street:${index}`] = m;
  }
  return out;
}

/** The way a line runs between two of its stops (by stop name, `from` first); null when not known. */
export type LinkPath = (key: string, from: string, to: string) => LonLat[] | null;

/** Purpose: a key for a pair of stops, the same in both directions. */
const pairKey = (a: string, b: string) => [a, b].sort().join("\u0000");

/**
 * Purpose: the routed way between each two consecutive stops of the street lines (through their via
 * points), by stop pair, for the links' paths. Lines whose legs were not routed give none.
 */
export function streetLinkPaths(
  streets: readonly { line: SavedStreetLine; index: number }[],
): Map<string, Map<string, { from: string; path: LonLat[] }>> {
  const out = new Map<string, Map<string, { from: string; path: LonLat[] }>>();
  for (const { line, index } of streets) {
    const pts = line.view.points;
    const into = new Map<number, LonLat[]>();
    for (const leg of [...(line.view.legs ?? [])].sort((a, b) => a.index - b.index))
      if (!into.has(leg.to) && leg.coords.length >= 2) into.set(leg.to, leg.coords);
    const m = new Map<string, { from: string; path: LonLat[] }>();
    // Every line is a circuit: its last leg runs back to the first point. Go round once from the first stop,
    // so the link over the end of the list (a loop's closing link, or a direction that starts near the end) is
    // drawn along its route too, not straight (O15).
    const s0 = pts.findIndex((p) => p.kind !== "via");
    let last: string | null = null;
    let path: LonLat[] | null = [];
    for (let i = 0; s0 >= 0 && i <= pts.length; i++) {
      const p = pts[(s0 + i) % pts.length]!;
      if (i > 0) {
        const c = into.get(p.id);
        path = path && c ? [...path, ...c] : null;
      }
      if (p.kind === "via") continue;
      const name = stopName(p);
      if (last !== null && path && path.length >= 2 && !m.has(pairKey(last, name)))
        m.set(pairKey(last, name), { from: last, path });
      last = name;
      path = [];
    }
    out.set(`street:${index}`, m);
  }
  return out;
}

/**
 * Purpose: the way of each link: along the street line's routed legs, or along the railway's tracks
 * (their centre lines from the rail engine). Inputs: the street lines, the tracks' centre lines and
 * the stop places (for the stations). Output: a `LinkPath`.
 */
export function linkPaths(
  streets: readonly { line: SavedStreetLine; index: number }[],
  tracks: readonly (readonly LonLat[])[],
  places: StopPlaces,
): LinkPath {
  const street = streetLinkPaths(streets);
  const rail = new Map<string, LonLat[] | null>();
  return (key, from, to) => {
    if (key.startsWith("street:")) {
      const found = street.get(key)?.get(pairKey(from, to));
      if (!found) return null;
      return found.from === from ? found.path : [...found.path].reverse();
    }
    if (!key.startsWith("rail:") || !tracks.length) return null;
    const a = places[key]?.get(from);
    const b = places[key]?.get(to);
    if (!a || !b) return null;
    const pk = `${from}\u0000${to}`;
    if (!rail.has(pk)) rail.set(pk, trackPath(tracks, a, b));
    return rail.get(pk) ?? null;
  };
}

/**
 * Purpose: the links to draw from the loads: each stop pair once per line, the fuller direction, along
 * `paths` where known. Links whose stops have no place are left out.
 */
export function crowdLinks(
  loads: Record<string, LineLoad>,
  places: StopPlaces,
  paths?: LinkPath,
): CrowdLink[] {
  const out: CrowdLink[] = [];
  for (const [key, load] of Object.entries(loads)) {
    const at = places[key];
    if (!at || !load.links) continue;
    const best = new Map<string, CrowdLink>();
    for (const l of load.links) {
      const a = at.get(l.from);
      const b = at.get(l.to);
      if (!a || !b || l.riders <= 0) continue;
      const pair = pairKey(l.from, l.to);
      const was = best.get(pair);
      if (!was || l.occupancy > was.occupancy) {
        const path = paths?.(key, l.from, l.to);
        best.set(pair, {
          line: load.name,
          from: a,
          to: b,
          occupancy: l.occupancy,
          ...(path ? { path } : {}),
        });
      }
    }
    out.push(...best.values());
  }
  return out;
}

type Data = GeoJSONSourceSpecification["data"];

/** Purpose: draw (or redraw) the links. Side effects: adds or updates the `capacity-crowding` layers. */
export function drawCrowding(map: MapLibreMap, links: readonly CrowdLink[]): void {
  const data = {
    type: "FeatureCollection",
    features: links.map((l) => {
      const full = Number.isFinite(l.occupancy) ? l.occupancy : 9.99;
      return {
        type: "Feature",
        properties: { full, label: `${Math.round(full * 100)} %` },
        geometry: { type: "LineString", coordinates: l.path ?? [l.from, l.to] },
      };
    }),
  } as Data;
  const src = map.getSource(SOURCE) as GeoJSONSource | undefined;
  if (src) {
    src.setData(data as never);
    return;
  }
  map.addSource(SOURCE, { type: "geojson", data });
  map.addLayer({
    id: LAYERS[0],
    type: "line",
    source: SOURCE,
    layout: { "line-cap": "round", "line-sort-key": ["get", "full"] as never },
    paint: {
      "line-width": ["interpolate", ["linear"], ["get", "full"], 0, 3, 1, 7, 2, 11] as never,
      "line-opacity": 0.85,
      "line-color": ["step", ["get", "full"], "#059669", 0.8, "#d97706", 1.0, "#dc2626"] as never,
    },
  });
  map.addLayer({
    id: LAYERS[1],
    type: "symbol",
    source: SOURCE,
    layout: {
      "symbol-placement": "line-center",
      "text-field": ["get", "label"],
      "text-size": 12,
    },
    paint: { "text-color": "#0f172a", "text-halo-color": "#ffffff", "text-halo-width": 2 },
  });
}

/** Purpose: take the crowding off the map. */
export function removeCrowding(map: MapLibreMap): void {
  for (const l of LAYERS) if (map.getLayer(l)) map.removeLayer(l);
  if (map.getSource(SOURCE)) map.removeSource(SOURCE);
}
