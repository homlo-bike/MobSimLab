/**
 * Which project's imported OpenStreetMap and elevation data the map tools read (ADR-0046). The open project
 * sets it; the street, railway, building, place and water requests then carry `project=<id>`, and the API answers
 * from the project's import where it covers the request (else live from OpenStreetMap). The OSM import's ID is
 * part of the URL too, so the browser's cached tiles are not reused after a new import.
 */

let project: string | null = null;
let osmImport: string | null = null;

/** Purpose: set (or clear, with null) the open project and its current OpenStreetMap import. */
export function setDataProject(id: string | null, importId: string | null = null): void {
  if (id !== project) {
    live = { tiles: 0, heights: 0, noImport: false };
    terrain = id ? waiting() : Promise.resolve(null);
    terrainNow = null;
  }
  project = id;
  osmImport = id ? importId : null;
  live = { ...live, noImport: nothingImported() };
  emit();
}

/** How long a calculation waits to learn the open project's elevation imports before reading heights anyway, ms. */
const TERRAIN_WAIT_MS = 3_000;
let tellTerrain: ((v: string | null) => void) | null = null;
/** Purpose: a promise of the open project's elevation imports, answered by `setTerrainImports` or after a wait. */
function waiting(): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    tellTerrain = resolve;
    setTimeout(() => resolve(null), TERRAIN_WAIT_MS);
  });
}
let terrain: Promise<string | null> = Promise.resolve(null);
/** The open project's elevation imports as last told ("|" or "" without any); null while not known. */
let terrainNow: string | null = null;
/** Purpose: whether the open project is known to have no OpenStreetMap and no elevation import at all. */
const nothingImported = () =>
  project !== null && osmImport === null && terrainNow !== null && terrainNow.replace("|", "") === "";

/**
 * Purpose: say which elevation imports the open project reads heights from (their IDs; "" without any), or null
 * when that is not known. Heights kept with the project are found by it, so a new import reads them again.
 */
export function setTerrainImports(version: string | null): void {
  if (tellTerrain) {
    tellTerrain(version);
    tellTerrain = null;
  }
  terrain = Promise.resolve(version);
  terrainNow = version;
  if (live.noImport !== nothingImported()) {
    live = { ...live, noImport: nothingImported() };
    emit();
  }
}

/**
 * Purpose: the open project with its elevation imports, as a key for heights kept with the project; null when
 * no project is open or its imports are not known (the heights are then not kept).
 */
export async function terrainDataKey(): Promise<string | null> {
  const id = project;
  const version = await terrain;
  return id && id === project && version !== null ? `${id}\u0000${version}` : null;
}

/** Purpose: the open project's current OpenStreetMap import, or null (none, or not known yet). */
export function osmImportNow(): string | null {
  return osmImport;
}

/** Purpose: the open project, for requests that send it in the body (terrain). */
export function dataProject(): string | null {
  return project;
}

/** Purpose: a map data URL with the open project (and its import) added; unchanged when no project is open. */
export function withProject(url: string): string {
  if (!project) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}project=${encodeURIComponent(project)}${osmImport ? `&osm=${encodeURIComponent(osmImport)}` : ""}`;
}

/**
 * Purpose: a location fact URL (country, holidays, climate) with the open project added, so the API keeps the
 * answer for the project and serves it from there next time (#140 step 3); unchanged when no project is open.
 */
export function withProjectFacts(url: string): string {
  if (!project) return url;
  return `${url}${url.includes("?") ? "&" : "?"}project=${encodeURIComponent(project)}`;
}

/** What the open project's tools read live, outside its imported data (#140 step 5). */
export interface LiveData {
  /** Map tiles (streets, railways, buildings, water) OpenStreetMap answered live. */
  tiles: number;
  /** Terrain heights read live. */
  heights: number;
  /** The project is known to have no map data import at all yet, so everything is read live. */
  noImport: boolean;
}

let live: LiveData = { tiles: 0, heights: 0, noImport: false };
const listeners = new Set<(l: LiveData) => void>();
const emit = () => listeners.forEach((f) => f(live));

/**
 * Purpose: note where a map data answer came from (the API's `X-MSL-Data-Source`: import, cache or live), so the
 * workspace can say when tools read data live outside the project's imports. Side effects: tells the listeners.
 */
export function noteSource(res: Response): void {
  if (!project || res.headers?.get?.("X-MSL-Data-Source") !== "live") return;
  live = { ...live, tiles: live.tiles + 1 };
  emit();
}

/** Purpose: note terrain heights read live outside the project's elevation import. */
export function noteLiveHeights(n: number): void {
  if (!project || !(n > 0)) return;
  live = { ...live, heights: live.heights + n };
  emit();
}

/** Purpose: what the open project's tools have read live so far; `f` is told of every change. */
export function watchLiveData(f: (l: LiveData) => void): () => void {
  listeners.add(f);
  f(live);
  return () => listeners.delete(f);
}
