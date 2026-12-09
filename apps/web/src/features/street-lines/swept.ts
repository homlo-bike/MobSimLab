import type { Translate } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import type {
  SweptConflictKind,
  SweptInput,
  SweptOutput,
  SweptPlace,
  SweptVehicle,
} from "../street-setup/lanes";
import type { DepotRules } from "../depots/types";
import { withUnit } from "../../i18n/units";
import type { Feature, FeatureCollection } from "./geojson";
import type { Check } from "./summary";
import { tileX, tileY } from "./tiles";
import type { LineView, LonLat } from "./types";

/**
 * The swept path of a street line's vehicle at its turns and stops (#292): what the lane engine is asked
 * (street-geometry `swept_paths`), the street tiles it needs, and the answer as map features and line checks.
 */

/** Street tiles are loaded this far either side of the route, m: the lanes and kerbs beside it. */
const TILE_MARGIN_M = 60;
/** Points along the route are taken at most this far apart when listing its tiles, m. */
const TILE_STEP_M = 200;
const M_PER_DEG = 111_320;

/** Purpose: each leg's route in its lane (`lane_coords`, else as routed), with at least two points. */
function legPaths(view: LineView): LonLat[][] {
  return view.legs.map((l) => l.lane_coords ?? l.coords).filter((c) => c.length >= 2);
}

/**
 * Purpose: the street tiles (`x/y` at the tile zoom) under the route and a margin beside it, so the lanes and
 * kerbs the vehicle passes are all there.
 */
export function sweptTiles(view: LineView): string[] {
  const keys = new Set<string>();
  const add = ([lon, lat]: LonLat) => {
    const dLat = TILE_MARGIN_M / M_PER_DEG;
    const dLon = dLat / Math.max(0.1, Math.cos((lat * Math.PI) / 180));
    for (const x of [lon - dLon, lon, lon + dLon])
      for (const y of [lat - dLat, lat, lat + dLat]) keys.add(`${tileX(x)}/${tileY(y)}`);
  };
  for (const path of legPaths(view))
    path.forEach((c, i) => {
      add(c);
      const next = path[i + 1];
      if (!next) return;
      const dx = (next[0] - c[0]) * M_PER_DEG * Math.cos((c[1] * Math.PI) / 180);
      const dy = (next[1] - c[1]) * M_PER_DEG;
      const steps = Math.ceil(Math.hypot(dx, dy) / TILE_STEP_M);
      for (let k = 1; k < steps; k++)
        add([c[0] + ((next[0] - c[0]) * k) / steps, c[1] + ((next[1] - c[1]) * k) / steps]);
    });
  return [...keys];
}

/**
 * Purpose: what the swept path check is given: the line's vehicle, the turning circle and clearance of the depot
 * rules (Project preferences), each leg's route in its lane and the stops (with a bay's recess).
 */
export function sweptInput(
  view: LineView,
  vehicle: SweptVehicle,
  rules: Pick<DepotRules, "turning_circle_m" | "swept_clearance_m">,
): SweptInput {
  return {
    vehicle,
    turning_circle_m: rules.turning_circle_m,
    clearance_m: rules.swept_clearance_m,
    legs: legPaths(view),
    stops: view.points
      .filter((p) => p.kind === "stop" || p.kind === "end_stop")
      .map((p) => ({ id: p.id, lonlat: p.lonlat, recess: p.recess ?? null })),
  };
}

/** Purpose: the swept paths as map features: body outlines, corner paths and the conflicts as points. */
export function sweptFeatures(out: SweptOutput): FeatureCollection {
  const features: Feature[] = [];
  for (const p of out.places) {
    const conflict = p.conflicts.length > 0;
    for (const ring of p.outlines)
      features.push({
        type: "Feature",
        properties: { part: "outline", conflict },
        geometry: { type: "Polygon", coordinates: [ring] },
      });
    for (const path of p.traces)
      features.push({
        type: "Feature",
        properties: { part: "trace", conflict },
        geometry: { type: "LineString", coordinates: path },
      });
    for (const c of p.conflicts)
      features.push({
        type: "Feature",
        properties: { part: "conflict", kind: c.kind },
        geometry: { type: "Point", coordinates: c.at },
      });
  }
  return { type: "FeatureCollection", features };
}

const KIND: Record<SweptConflictKind, MessageKey> = {
  kerb: "street.swept.kerb",
  parked: "street.swept.parked",
  oncoming: "street.swept.oncoming",
  lane: "street.swept.lane",
};

/** Purpose: where a place is, in words: "at stop 3 · Market" or "at the 90° turn". */
function placeName(p: SweptPlace, view: LineView, t: Translate): string {
  const stop = p.stop === null ? undefined : view.points.find((q) => q.id === p.stop);
  if (stop) return t("street.swept.atStop", { name: `${stop.seq + 1} · ${stop.name}` });
  return t("street.swept.atTurn", { degrees: Math.round(p.turn_deg) });
}

/**
 * Purpose: one warning for each turn or stop where the vehicle's body reaches over a kerb, near parked cars or into
 * another lane, naming each kind with the deepest reach; `at` is the worst spot.
 */
export function sweptChecks(out: SweptOutput, view: LineView, t: Translate): Check[] {
  return out.places
    .filter((p) => p.conflicts.length > 0)
    .map((p) => {
      const deepest = new Map<SweptConflictKind, number>();
      for (const c of p.conflicts) deepest.set(c.kind, Math.max(deepest.get(c.kind) ?? 0, c.depth_m));
      const worst = p.conflicts.reduce((a, b) => (b.depth_m > a.depth_m ? b : a));
      const problems = (Object.keys(KIND) as SweptConflictKind[])
        .filter((k) => deepest.has(k))
        .map((k) => t(KIND[k], { depth: withUnit(Math.max(0.1, deepest.get(k)!).toFixed(1), "m") }))
        .join(", ");
      return {
        sev: "warn" as const,
        text: t("street.swept.check", { place: placeName(p, view, t), problems }),
        at: worst.at,
        rule: "swept_path",
      };
    });
}
