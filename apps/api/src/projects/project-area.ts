import proj4 from "proj4";
import type { Database } from "../db/database";
import { drawnPoints as allDrawnPoints } from "../shared/drawn-points";
import { type AreaPolygon, polygonsBox, storedPolygons } from "./area-polygons";

/**
 * The project area (06-gis §1, §3): the polygons the planner drew in the area window (area-polygons.ts), each with
 * a detail setting. Map data (OpenStreetMap, elevation, population) is imported only for them; a project without
 * polygons has no area yet. `drawnPoints` lists everything drawn (street lines, the railway design, the road
 * depots, the GIS regions and the cargo bike route) for the checks that warn about drawing outside the area; the
 * railway is stored in metres on a transverse Mercator centred on its origin (crates/rail-design/src/proj.rs),
 * which is converted back here.
 */

export type Bbox = [number, number, number, number];

/** The project area. */
export interface ProjectArea {
  /** The box round the polygons, `[west, south, east, north]` in degrees: what box-based imports cover. */
  bbox: Bbox;
  /** The polygons the planner drew, or the automatic ones round what is drawn. Never empty. */
  polygons: AreaPolygon[];
}

type LonLat = [number, number];

/**
 * Purpose: every drawn point of a project's drawings, by drawing kind, in degrees (the railway's metres turned
 * with proj4 on the WGS 84 ellipsoid).
 * Inputs: the drawing documents by kind (as saved). Output: the points; malformed parts are skipped.
 */
export function drawnPoints(docs: Record<string, unknown>): LonLat[] {
  return allDrawnPoints(docs, ([lon0, lat0], xy) => {
    const tm = proj4(
      `+proj=tmerc +lat_0=${lat0} +lon_0=${lon0} +k=1 +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs`,
      "EPSG:4326",
    );
    return xy.map((p) => tm.forward(p) as LonLat);
  });
}

/** Purpose: the box round some points, or null when there are none. */
export function boxOf(points: LonLat[]): Bbox | null {
  if (!points.length) return null;
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of points) {
    w = Math.min(w, lon);
    s = Math.min(s, lat);
    e = Math.max(e, lon);
    n = Math.max(n, lat);
  }
  return [w, s, e, n];
}

/** Purpose: the box round two boxes, either of which may be missing. */
export function joinBoxes(a: Bbox | null, b: Bbox | null): Bbox | null {
  if (!a) return b;
  if (!b) return a;
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

/** Buffer round the drawing of a project saved without an area, km (the area before polygons, 06-gis §1). */
export const DRAWN_AREA_BUFFER_KM = 2;

/**
 * Purpose: a box widened by `km` on every side (metres to degrees at the box's widest latitude), clamped to
 * the longitudes and latitudes a polygon may have.
 */
export function bufferedBox(b: Bbox, km: number): Bbox {
  const dLat = (km * 1000) / 111_320;
  const lat = Math.min(85, Math.max(Math.abs(b[1]), Math.abs(b[3])));
  const dLon = dLat / Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  return [
    Math.max(-180, b[0] - dLon),
    Math.max(-85, b[1] - dLat),
    Math.min(180, b[2] + dLon),
    Math.min(85, b[3] + dLat),
  ];
}

/**
 * Purpose: the project area of a project that has none, such as one saved before projects had drawn polygons
 * (its area was the box round the drawing widened by 2 km): one full-detail polygon round the drawing, so map
 * data can be imported without drawing the area again.
 * Inputs: the drawing documents by kind, the polygon's name. Output: the polygons; none when nothing is drawn.
 */
export function areaRoundDrawing(docs: Record<string, unknown>, name: string): AreaPolygon[] {
  const box = boxOf(drawnPoints(docs));
  if (!box) return [];
  const [w, s, e, n] = bufferedBox(box, DRAWN_AREA_BUFFER_KM);
  return [
    {
      id: "a1",
      name: name.trim().slice(0, 200) || "Project area",
      detail: "full",
      ring: [
        [w, s],
        [e, s],
        [e, n],
        [w, n],
        [w, s],
      ],
    },
  ];
}

/**
 * Purpose: the polygons of a project's area as stored: the drawn ones, or in automatic mode (migration 0062) the
 * ones worked out from what is drawn (projects/area-keeper.ts).
 */
export function areaPolygonsOf(row: {
  area_mode?: string | null;
  area_polygons?: unknown;
  auto_area_polygons?: unknown;
}): AreaPolygon[] {
  return storedPolygons(row.area_mode === "auto" ? row.auto_area_polygons : row.area_polygons);
}

/**
 * Purpose: a project's area: the polygons the planner drew, or in automatic mode the ones round what is drawn, in
 * the same shape, so every reader works with either. Inputs: database, project id. Output: the area, or null when
 * the project has none yet (nothing drawn in automatic mode). The caller checks access first.
 */
export async function projectArea(db: Database, projectId: string): Promise<ProjectArea | null> {
  const p = await db
    .selectFrom("project.project")
    .select(["area_mode", "area_polygons", "auto_area_polygons"])
    .where("id", "=", projectId)
    .executeTakeFirst();
  const polygons = p ? areaPolygonsOf(p) : [];
  const bbox = polygonsBox(polygons);
  return bbox ? { bbox, polygons } : null;
}
