/**
 * The parts of a railway's build that the pinned layers (workspace/PinnedLayers.tsx) and the railway's backdrop on
 * other tools (workspace/OtherModesLayer.tsx) draw, cut out where the build runs (railBuild.worker.ts), so only
 * those parts cross to the page.
 */
import type { FeatureCollection, RailView } from "./types";

/** A feature of a built layer. */
type Feature = FeatureCollection["features"][number];
/** A position: `[lon, lat]`, maybe with more numbers after. */
type Position = number[];

/** What the pinned layers use of a built track. */
export type TrackLines = Pick<RailView["tracks"][number], "id" | "length_m" | "centre" | "lines">;

/** The built stations and tracks' lines (a whole view has them too). */
export interface PinsView {
  stations: RailView["stations"];
  tracks: TrackLines[];
}

/**
 * Purpose: of a quick build in parts (the view's text before and after its layers, then the layers), the stations
 * and each track's id, length, centre line and lines of track, as JSON text: what the pinned layers draw
 * (workspace/PinnedLayers.tsx). The whole view of a national network is tens of MB; this is a small part of it.
 */
export function pinsOf(parts: string[]): string {
  const v = JSON.parse(`${parts[0]}{}${parts[1]}`) as {
    stations?: unknown[];
    tracks?: { id: number; length_m: number; centre: unknown; lines?: unknown }[];
  };
  return JSON.stringify({
    stations: v.stations ?? [],
    tracks: (v.tracks ?? []).map((t) => ({
      id: t.id,
      length_m: t.length_m,
      centre: t.centre,
      ...(t.lines === undefined ? {} : { lines: t.lines }),
    })),
  });
}

/**
 * Purpose: of a quick build in parts, the layers named (a JSON list of names) as JSON text
 * `{ name: FeatureCollection }`; a layer the build does not have is left out. With `toleranceM` above 0, lines are
 * thinned to within that many metres of the drawn ones (`thinFeature`), for a map zoomed out too far to show more.
 */
export function layersOf(parts: string[], names: string, toleranceM = 0): string {
  const want = new Set(JSON.parse(names) as string[]);
  const out: string[] = [];
  for (let i = 2; i + 1 < parts.length; i += 2) {
    const name = parts[i]!;
    if (!want.has(name)) continue;
    // One feature per line (JSON text has no line breaks).
    const text = parts[i + 1]!;
    let lines = text ? text.split("\n") : [];
    if (toleranceM > 0)
      lines = lines.map((f) => JSON.stringify(thinFeature(JSON.parse(f) as Feature, toleranceM)));
    out.push(`${JSON.stringify(name)}:{"type":"FeatureCollection","features":[${lines.join(",")}]}`);
  }
  return `{${out.join(",")}}`;
}

/** Metres in a degree of latitude. */
const M_PER_DEG = 111_195;

/**
 * Purpose: a line thinned to within `toleranceM` metres of it (Douglas-Peucker), keeping its ends; positions are
 * `[lon, lat, ...]`, measured on a plane around the line's first point (pure).
 */
export function thinLine<P extends readonly number[]>(pts: readonly P[], toleranceM: number): P[] {
  if (pts.length <= 2 || !(toleranceM > 0)) return [...pts];
  const kx = M_PER_DEG * Math.cos((pts[0]![1]! * Math.PI) / 180);
  const xy = pts.map((p) => [p[0]! * kx, p[1]! * M_PER_DEG] as const);
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = xy[a]!;
    const [bx, by] = xy[b]!;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let far = -1;
    let farD = toleranceM;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = xy[i]!;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
      const d = Math.hypot(px - ax - t * dx, py - ay - t * dy);
      if (d > farD) {
        farD = d;
        far = i;
      }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Purpose: a feature with its lines and rings thinned (`thinLine`); points as they were (pure). */
export function thinFeature(f: Feature, toleranceM: number): Feature {
  const g = f.geometry;
  if (!g) return f;
  const line = (c: Position[]) => thinLine(c, toleranceM);
  // A ring keeps at least four positions, so it stays a ring.
  const ring = (c: Position[]) => {
    const r = line(c);
    return r.length >= 4 ? r : c;
  };
  const with_ = (coordinates: unknown): Feature => ({ ...f, geometry: { ...g, coordinates } });
  switch (g.type) {
    case "LineString":
      return with_(line(g.coordinates as Position[]));
    case "MultiLineString":
      return with_((g.coordinates as Position[][]).map(line));
    case "Polygon":
      return with_((g.coordinates as Position[][]).map(ring));
    case "MultiPolygon":
      return with_((g.coordinates as Position[][][]).map((p) => p.map(ring)));
    default:
      return f;
  }
}
