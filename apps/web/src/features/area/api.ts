import { pointInRing, ringAreaKm2, ringsAreaKm2 } from "@shared/rings";
import { get, send } from "../../session/api";

// The ring geometry as the API works it out.
export { pointInRing, ringAreaKm2, ringsAreaKm2 };

export type LonLat = [number, number];

/** How much map data a polygon holds: everything, or only what an intercity corridor needs. */
export type AreaDetail = "full" | "main";

/** A polygon of the project area, drawn in the area window (apps/api/src/projects/area-polygons.ts). */
export interface AreaPolygon {
  /** `a` and letters or digits. */
  id: string;
  name: string;
  detail: AreaDetail;
  /** Outer ring `[lon, lat]`, closed. */
  ring: LonLat[];
}

/** What some polygons hold, and the instance's limit (apps/api/src/projects/area-polygons.ts `AreaEstimate`). */
export interface AreaEstimate {
  areaKm2: number;
  tiles: { full: number; main: number };
  /** Estimated map data, bytes. */
  bytes: number;
  polygons: { id: string; areaKm2: number; bytes: number }[];
  limitBytes: number;
  overLimit: boolean;
  /** Editing a saved area: what the new area adds to it (nothing is downloaded for the rest). */
  added?: { tiles: number; bytes: number };
  /**
   * Where the area's OpenStreetMap data comes from: Overpass up to its limit for the largest polygon, else
   * Geofabrik; and, editing a saved area, where the saved area's came from.
   */
  osm?: {
    method: "overpass" | "geofabrik";
    previousMethod?: "overpass" | "geofabrik";
    overpassMaxKm2: number;
  };
}

/** One import queued (or not) when the area was saved. */
export interface AreaImport {
  kind: "osm" | "dem" | "population";
  status: "queued" | "current" | "failed";
  reason?: string;
}

/** A country of the project area, with its share of the area (apps/api/src/projects/area-facts.ts). */
export interface AreaCountry {
  iso2: string;
  iso3: string | null;
  name: string;
  share: number;
}

/** Where the project area comes from: the polygons the planner drew, or worked out from what is drawn. */
export type AreaMode = "drawn" | "auto";

/** The automatic area's distances, m: round stations, stops and depots, and either side of the lines. */
export interface AreaDistances {
  stationM: number;
  lineM: number;
}

/** How often an automatic area waiting for its update is read again, in case its ping was lost, ms. */
export const AREA_RECHECK_MS = 30_000;
/** The automatic area's distances a project starts with (apps/api/src/projects/auto-area.ts). */
export const AREA_DISTANCES: AreaDistances = { stationM: 1000, lineM: 500 };
/** The distances a planner may choose, m, as the API takes them. */
export const STATION_M_RANGE = [100, 10_000] as const;
export const LINE_M_RANGE = [100, 5000] as const;

/** What `GET /api/projects/:id/area` answers. */
export interface AreaView {
  /** Where the area comes from (absent from servers before the automatic area: drawn). */
  mode?: AreaMode;
  /** The automatic area's distances. */
  distances?: AreaDistances;
  /** In automatic mode, whether the area waits for its update after a change to the drawing. */
  updating?: boolean;
  /** Whether the planner has drawn an area, kept while the area follows the drawing (absent from older servers). */
  drawn?: boolean;
  /** The polygons of the area; empty until the planner draws one (automatic: until something is drawn). */
  polygons: AreaPolygon[];
  estimate: AreaEstimate;
  /** The box round the polygons, or null without polygons. */
  bbox: [number, number, number, number] | null;
  /** When the area's map data was last downloaded, or null. */
  dataDate: string | null;
  /** Whether the planner opted in to downloading the area's map data (an import was started, done or not). */
  downloads?: boolean;
  /** The area's countries, looked up once; the first is the project's country. Null until looked up. */
  countries?: { main: AreaCountry | null; countries: AreaCountry[] } | null;
}

/** Purpose: what some polygons would hold; with `previous`, also what they add to that saved area. */
export type EstimateArea = (polygons: AreaPolygon[], previous?: AreaPolygon[]) => Promise<AreaEstimate>;

export interface ProjectAreaApi {
  get(): Promise<AreaView>;
  /** Set the polygons and, with `importData`, download the map data for them. */
  set(polygons: AreaPolygon[], importData?: boolean): Promise<AreaView & { imports: AreaImport[] }>;
  /** Download the area's map data again (Refresh map data). */
  refresh(): Promise<{ imports: AreaImport[] }>;
  /** Choose where the area comes from and, for the automatic area, its distances (left out: as they are). Absent:
   * the area is drawn only (a server or test without the automatic area). */
  setMode?(mode: AreaMode, distances?: Partial<AreaDistances>): Promise<AreaView>;
  estimate: EstimateArea;
}

/** Purpose: the estimate endpoint, which works before a project exists (New project). */
export function areaEstimator(csrf: string): EstimateArea {
  return (polygons, previous) =>
    send<AreaEstimate>("POST", "/api/area/estimate", csrf, previous ? { polygons, previous } : { polygons });
}

/** Purpose: the project area endpoints of one project. */
export function projectAreaApi(projectId: string, csrf: string): ProjectAreaApi {
  const base = `/api/projects/${encodeURIComponent(projectId)}/area`;
  return {
    get: () => get<AreaView>(base),
    set: (polygons, importData = false) => send("PUT", base, csrf, { polygons, import: importData }),
    refresh: () => send("POST", `${base}/refresh`, csrf),
    setMode: (mode, distances = {}) => send("PUT", `${base}/mode`, csrf, { mode, ...distances }),
    estimate: areaEstimator(csrf),
  };
}

/** Purpose: a new polygon id that none of `taken` has. */
export function newPolygonId(taken: readonly { id: string }[]): string {
  const ids = new Set(taken.map((p) => p.id));
  for (let n = taken.length + 1; ; n++) if (!ids.has(`a${n}`)) return `a${n}`;
}

/** Purpose: whether a point lies inside any of the polygons. */
export function inArea(p: LonLat, polygons: readonly { ring: readonly LonLat[] }[]): boolean {
  return polygons.some((a) => pointInRing(p, a.ring));
}

/**
 * Purpose: about how much of a ring lies outside the polygons, km², sampled on a grid over the ring's box.
 * Output: 0 when it lies wholly inside.
 */
export function outsideKm2(
  ring: readonly LonLat[],
  polygons: readonly { ring: readonly LonLat[] }[],
): number {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  const [w, e, s, n] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const steps = 60;
  let inRing = 0;
  let out = 0;
  for (let i = 0; i < steps; i++)
    for (let j = 0; j < steps; j++) {
      const p: LonLat = [w + ((i + 0.5) * (e - w)) / steps, s + ((j + 0.5) * (n - s)) / steps];
      if (!pointInRing(p, ring)) continue;
      inRing++;
      if (!inArea(p, polygons)) out++;
    }
  return inRing ? (ringAreaKm2(ring) * out) / inRing : 0;
}

/** Purpose: megabytes for a byte count, rounded for people (at least 1 once there is anything). */
export function megabytes(bytes: number): number {
  return bytes <= 0 ? 0 : Math.max(1, Math.round(bytes / 1024 / 1024));
}
