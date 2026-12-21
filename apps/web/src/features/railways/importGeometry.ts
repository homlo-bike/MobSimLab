/**
 * Track geometry from a GIS file (#324): the lines of a GeoJSON, KML or KMZ file become tracks of the drawing,
 * so a network drawn elsewhere does not have to be clicked in again point by point.
 *
 * Only lines are read. Lines that meet end to end and run on (B057 / O51) become one track, as OSM ways do in
 * the take-over; every other line becomes one track with free ends. A track's corner points are the line's
 * vertices, thinned so that points which do not change the course by more than SIMPLIFY_M are left out.
 * Stations and switches are not made: a GIS line does not say where they are.
 */
import { readZip } from "../gtfs/zip";
import { nextId } from "./doc";
import type { NewTrackOpts } from "./railPanelTypes";
import type { LonLat, Network, Track } from "./types";

/** One line of the file: its name, if it has one, and its points in degrees. */
export interface ImportedLine {
  name: string;
  coords: LonLat[];
}

/** Largest file read, in bytes (a national network as KML is a few MB). */
export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;
/** Most lines taken from one file. */
export const MAX_IMPORT_LINES = 2000;
/** Most corner points over all imported tracks, after thinning. */
export const MAX_IMPORT_POINTS = 20_000;
/** A vertex nearer than this to the straight line between its kept neighbours is left out, in metres. */
export const SIMPLIFY_M = 5;
/** Line ends nearer than this to each other are on one spot, in metres (as in the OSM take-over). */
export const SAME_SPOT_M = 0.5;
/** Two lines meeting on one spot carry on as one track when the course turns there by less than this (rad). */
const CARRY_ON_RAD = Math.PI / 4;

/** Why a file could not be imported; `key` is the message's translation key. */
export class ImportError extends Error {
  constructor(
    readonly key: "rail.import.unreadable" | "rail.import.noLines" | "rail.import.tooLarge",
    detail = "",
  ) {
    super(detail || key);
  }
}

const isLonLat = (c: unknown): c is [number, number] =>
  Array.isArray(c) &&
  typeof c[0] === "number" &&
  typeof c[1] === "number" &&
  Number.isFinite(c[0]) &&
  Number.isFinite(c[1]) &&
  Math.abs(c[0]) <= 180 &&
  Math.abs(c[1]) <= 90;

/** Purpose: a line's usable points: valid positions, without a point repeated straight after itself. */
function clean(coords: unknown): LonLat[] {
  if (!Array.isArray(coords)) return [];
  const out: LonLat[] = [];
  for (const c of coords) {
    if (!isLonLat(c)) continue;
    const last = out[out.length - 1];
    if (!last || last[0] !== c[0] || last[1] !== c[1]) out.push([c[0], c[1]]);
  }
  return out;
}

/**
 * Purpose: the lines of a GeoJSON document (RFC 7946).
 * Inputs: the parsed JSON: a FeatureCollection, a Feature, or a geometry; LineString and MultiLineString are
 * taken, also inside a GeometryCollection, everything else is passed over. Output: the lines, named after the
 * feature's `name` property.
 */
export function linesFromGeoJson(json: unknown): ImportedLine[] {
  const out: ImportedLine[] = [];
  const walk = (g: unknown, name: string): void => {
    if (!g || typeof g !== "object") return;
    const o = g as Record<string, unknown>;
    switch (o.type) {
      case "FeatureCollection":
        if (Array.isArray(o.features)) for (const f of o.features) walk(f, name);
        break;
      case "Feature": {
        const p = (o.properties ?? {}) as Record<string, unknown>;
        const n = [p.name, p.Name, p.title].find((v) => typeof v === "string" && v.trim());
        walk(o.geometry, typeof n === "string" ? n.trim() : name);
        break;
      }
      case "GeometryCollection":
        if (Array.isArray(o.geometries)) for (const x of o.geometries) walk(x, name);
        break;
      case "LineString":
        out.push({ name, coords: clean(o.coordinates) });
        break;
      case "MultiLineString":
        if (Array.isArray(o.coordinates)) for (const c of o.coordinates) out.push({ name, coords: clean(c) });
        break;
    }
  };
  walk(json, "");
  return out.filter((l) => l.coords.length >= 2);
}

/**
 * Purpose: the lines of a KML document (OGC KML 2.2): every LineString of every Placemark, also inside a
 * MultiGeometry, and Google's `gx:Track`. Output: the lines, named after their Placemark.
 * Throws ImportError when the text is not XML.
 */
export function linesFromKml(text: string): ImportedLine[] {
  const xml = new DOMParser().parseFromString(text, "application/xml");
  if (xml.getElementsByTagName("parsererror").length) throw new ImportError("rail.import.unreadable");
  const local = (e: Element) => e.localName ?? e.tagName.replace(/^.*:/, "");
  const all = (root: Element | Document, tag: string) =>
    [...root.getElementsByTagName("*")].filter((e) => local(e) === tag);
  const nameOf = (e: Element): string => {
    for (let p: Element | null = e; p; p = p.parentElement)
      if (local(p) === "Placemark") {
        const n = [...p.children].find((c) => local(c) === "name");
        return n?.textContent?.trim() ?? "";
      }
    return "";
  };
  const out: ImportedLine[] = [];
  for (const ls of all(xml, "LineString")) {
    const c = [...ls.children].find((x) => local(x) === "coordinates")?.textContent ?? "";
    // "lon,lat[,alt]" tuples apart by white space.
    const coords = c
      .trim()
      .split(/\s+/)
      .map((t) => t.split(",").map(Number));
    out.push({ name: nameOf(ls), coords: clean(coords) });
  }
  for (const tr of all(xml, "Track")) {
    // gx:coord is "lon lat alt".
    const coords = [...tr.children]
      .filter((x) => local(x) === "coord")
      .map((x) => (x.textContent ?? "").trim().split(/\s+/).map(Number));
    out.push({ name: nameOf(tr), coords: clean(coords) });
  }
  return out.filter((l) => l.coords.length >= 2);
}

/**
 * Purpose: the lines of a file the planner picked.
 * Inputs: the file's name (its ending decides the format: .geojson or .json, .kml, .kmz) and bytes.
 * Output: the lines. Throws ImportError: the file is too large, cannot be read as its format, or has no line.
 */
export async function readGeometryFile(name: string, bytes: Uint8Array): Promise<ImportedLine[]> {
  if (bytes.length > MAX_IMPORT_BYTES) throw new ImportError("rail.import.tooLarge");
  const ending = name.toLowerCase().split(".").pop() ?? "";
  const text = () => new TextDecoder().decode(bytes);
  let lines: ImportedLine[];
  try {
    if (ending === "kmz") {
      // A KMZ is a zip with one main KML (doc.kml by convention) and perhaps more beside it.
      // Unpacked at most 4 times the largest file read: a small zip bomb would fill the memory (code review
      // 2026-12-21, M6; agents import KMZ files on the server).
      const files = await readZip(bytes, (n) => n.toLowerCase().endsWith(".kml"), 4 * MAX_IMPORT_BYTES);
      lines = Object.values(files).flatMap(linesFromKml);
    } else if (ending === "kml") lines = linesFromKml(text());
    else lines = linesFromGeoJson(JSON.parse(text()));
  } catch (e) {
    if (e instanceof ImportError) throw e;
    throw new ImportError("rail.import.unreadable", e instanceof Error ? e.message : String(e));
  }
  if (lines.length === 0) throw new ImportError("rail.import.noLines");
  if (lines.length > MAX_IMPORT_LINES) throw new ImportError("rail.import.tooLarge");
  return lines;
}

/**
 * Purpose: thin a line in local metres (Douglas and Peucker, 1973): keep the ends and every point that lies
 * farther than `toleranceM` from the straight line between the kept points round it.
 */
export function simplify(points: [number, number][], toleranceM = SIMPLIFY_M): [number, number][] {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = points[a]!;
    const [bx, by] = points[b]!;
    const len = Math.hypot(bx - ax, by - ay);
    let worst = -1;
    let far = toleranceM;
    for (let i = a + 1; i < b; i++) {
      const [x, y] = points[i]!;
      const d =
        len === 0 ? Math.hypot(x - ax, y - ay) : Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / len;
      if (d > far) {
        far = d;
        worst = i;
      }
    }
    if (worst > 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

type XY = [number, number];

/**
 * Purpose: chain lines that meet end to end into one line each (B057 / O51). A line drawn in a GIS often stops
 * at a node and the next one starts there; as separate tracks their ends stayed free although they share the
 * spot. Inputs: the lines in local metres. Output: the chains, each as the indexes of its lines in order with
 * whether each is reversed. On a spot where ends meet, the two that turn least (under 45°) carry on, then the
 * next two, and the rest end there (a junction, which needs a switch the file does not give).
 */
export function chainLines(lines: readonly XY[][]): { line: number; reversed: boolean }[][] {
  // End e of line i is 2i (its start) or 2i + 1 (its end); `out` points away from the line.
  const at = (e: number): XY => {
    const l = lines[e >> 1]!;
    return e & 1 ? l[l.length - 1]! : l[0]!;
  };
  const out = (e: number): XY => {
    const l = lines[e >> 1]!;
    const [p, q] = e & 1 ? [l[l.length - 1]!, l[l.length - 2]!] : [l[0]!, l[1]!];
    const len = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1;
    return [(p[0] - q[0]) / len, (p[1] - q[1]) / len];
  };
  const cell = (p: XY) => `${Math.floor(p[0] / SAME_SPOT_M)},${Math.floor(p[1] / SAME_SPOT_M)}`;
  const grid = new Map<string, number[]>();
  for (let e = 0; e < lines.length * 2; e++) {
    const k = cell(at(e));
    grid.set(k, [...(grid.get(k) ?? []), e]);
  }
  const cands: [number, number, number][] = [];
  for (let a = 0; a < lines.length * 2; a++) {
    const [x, y] = at(a);
    const [cx, cy] = [Math.floor(x / SAME_SPOT_M), Math.floor(y / SAME_SPOT_M)];
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const b of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (b <= a || b >> 1 === a >> 1) continue;
          const q = at(b);
          if (Math.hypot(q[0] - x, q[1] - y) > SAME_SPOT_M) continue;
          const [da, db] = [out(a), out(b)];
          const turn = Math.acos(Math.min(1, Math.max(-1, -(da[0] * db[0] + da[1] * db[1]))));
          if (turn < CARRY_ON_RAD) cands.push([turn, a, b]);
        }
  }
  cands.sort((p, q) => p[0] - q[0]);
  const partner = new Map<number, number>();
  for (const [, a, b] of cands) {
    if (partner.has(a) || partner.has(b)) continue;
    partner.set(a, b);
    partner.set(b, a);
  }
  const seen = new Uint8Array(lines.length);
  const chains: { line: number; reversed: boolean }[][] = [];
  const walk = (line: number, entry: number) => {
    const chain: { line: number; reversed: boolean }[] = [];
    let [i, e] = [line, entry];
    while (!seen[i]) {
      seen[i] = 1;
      chain.push({ line: i, reversed: (e & 1) === 1 });
      const next = partner.get(e ^ 1);
      if (next === undefined) break;
      [i, e] = [next >> 1, next];
    }
    chains.push(chain);
  };
  // From each free end first, so a chain runs from end to end; what is left is closed loops.
  for (let i = 0; i < lines.length; i++) {
    if (seen[i]) continue;
    if (!partner.has(2 * i)) walk(i, 2 * i);
    else if (!partner.has(2 * i + 1)) walk(i, 2 * i + 1);
  }
  for (let i = 0; i < lines.length; i++) if (!seen[i]) walk(i, 2 * i);
  return chains.sort((p, q) => p[0]!.line - q[0]!.line);
}

/** What an import did, for the note the planner reads. */
export interface ImportResult {
  doc: Network;
  /** Ids of the new tracks. */
  ids: number[];
  /** Corner points in the file's lines and kept after thinning. */
  pointsRead: number;
  pointsKept: number;
  /** Lines left out because they were shorter than a metre. */
  skipped: number;
}

/**
 * Purpose: add imported lines to a drawing as tracks.
 * Inputs: the drawing, the lines, `toLocal` (degrees to the drawing's metres) and the settings of new tracks
 * (single or double, level, power, use), which every imported track takes.
 * Output: the new drawing and what was done. Each line, or chain of lines meeting end to end (chainLines), is
 * one track from a free end to a free end, named after its first line, with the thinned vertices as corner points and automatic curve radii. Throws ImportError when the lines hold
 * more corner points than MAX_IMPORT_POINTS.
 */
export function addImportedLines(
  doc: Network,
  lines: readonly ImportedLine[],
  toLocal: (at: LonLat) => [number, number],
  opts: NewTrackOpts,
): ImportResult {
  let id = nextId(doc);
  const tracks: Track[] = [];
  let pointsRead = 0;
  let pointsKept = 0;
  let skipped = 0;
  const pathLength = (p: XY[]) =>
    p.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - p[i]![0], q[1] - p[i]![1]), 0);
  // Lines shorter than a metre are left out before chaining, so that they do not join others.
  const kept: { line: ImportedLine; local: XY[] }[] = [];
  for (const line of lines) {
    pointsRead += line.coords.length;
    const p = line.coords.map(toLocal);
    if (pathLength(p) < 1) skipped++;
    else kept.push({ line, local: p });
  }
  for (const chain of chainLines(kept.map((k) => k.local))) {
    const l = kept[chain[0]!.line]!.line;
    const joined: XY[] = [];
    for (const { line, reversed } of chain) {
      const p = reversed ? [...kept[line]!.local].reverse() : kept[line]!.local;
      joined.push(...(joined.length ? p.slice(1) : p));
    }
    const pts = simplify(joined);
    const [first, last] = [pts[0]!, pts[pts.length - 1]!];
    pointsKept += pts.length;
    if (pointsKept > MAX_IMPORT_POINTS) throw new ImportError("rail.import.tooLarge");
    tracks.push({
      id: id++,
      name: l.name.slice(0, 120),
      start: { type: "free", x: first[0], y: first[1], level: opts.level },
      end: { type: "free", x: last[0], y: last[1], level: opts.level },
      points: pts.slice(1, -1).map(([x, y]) => ({ x, y })),
      tracks: opts.tracks,
      level: opts.level,
      power: opts.power,
      use: opts.use,
      bed: "auto",
      lead_start_m: 30,
      lead_end_m: 30,
    });
  }
  if (tracks.length === 0) throw new ImportError("rail.import.noLines");
  return {
    doc: { ...doc, tracks: [...doc.tracks, ...tracks] },
    ids: tracks.map((t) => t.id),
    pointsRead,
    pointsKept,
    skipped,
  };
}

/** Purpose: the lines' bounding box as `[[west, south], [east, north]]`, as the map's `fitBounds` takes it. */
export function boundsOf(lines: readonly ImportedLine[]): [LonLat, LonLat] {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const l of lines)
    for (const [x, y] of l.coords) {
      w = Math.min(w, x);
      e = Math.max(e, x);
      s = Math.min(s, y);
      n = Math.max(n, y);
    }
  return [
    [w, s],
    [e, n],
  ];
}

/** Purpose: the middle of the lines' bounding box, the origin for a drawing that starts with an import. */
export function centreOf(lines: readonly ImportedLine[]): LonLat {
  const [[w, s], [e, n]] = boundsOf(lines);
  return [(w + e) / 2, (s + n) / 2];
}
