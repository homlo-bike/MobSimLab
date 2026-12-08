/**
 * Traffic counts and a car matrix from CSV files (#286). Fields are separated by commas, semicolons or tabs;
 * a header row is optional. Rows that cannot be read are reported by their row number.
 */
import { csvFields } from "../demand/Calibration";
import { parseClock } from "../journey-planner/format";
import type { TrafficCount, UploadedMatrix } from "./types";

/** Most counts a project keeps (apps/api `traffic-counts` drawing). */
export const MAX_COUNTS = 5000;
/** Most rows of an uploaded matrix. */
export const MAX_MATRIX_ROWS = 200_000;

/** Compass words a direction may be given as. */
const COMPASS: Record<string, number> = {
  n: 0,
  ne: 45,
  e: 90,
  se: 135,
  s: 180,
  sw: 225,
  w: 270,
  nw: 315,
};

/** Purpose: a direction as degrees from north: a number, or N, NE, E, … ; null for both ways or unreadable. */
export function direction(v: string): number | null | undefined {
  const s = v.trim().toLowerCase();
  if (!s || s === "both") return null;
  if (s in COMPASS) return COMPASS[s]!;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n <= 360 ? n % 360 : undefined;
}

/** What reading a file gave: the rows read, and the numbers of the rows that could not be read. */
export interface Read<T> {
  items: T[];
  bad: number[];
  /** True when the file had more rows than kept. */
  capped: boolean;
}

/**
 * Purpose: traffic counts from CSV with the columns name, kind (street or junction), longitude, latitude,
 * direction (degrees from north, N, NE, …, or empty for both ways), from (HH:MM), to (HH:MM) and cars.
 * Output: the counts with new ids (from `newId`), and the rows that could not be read.
 */
export function parseCountsCsv(text: string, newId: () => string): Read<TrafficCount> {
  const items: TrafficCount[] = [];
  const bad: number[] = [];
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  lines.forEach((raw, i) => {
    if (!raw.trim()) return;
    const [name = "", kind = "", lon = "", lat = "", dir = "", from = "", to = "", cars = ""] =
      csvFields(raw);
    if (i === 0 && kind.toLowerCase() === "kind") return;
    const k = kind.trim().toLowerCase();
    const x = Number(lon);
    const y = Number(lat);
    const a = parseClock(from);
    const b = to.trim() === "24:00" ? 86_400 : parseClock(to);
    const n = Number(cars.replace(/\s/g, ""));
    const towards = direction(dir);
    if (
      (k !== "street" && k !== "junction") ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      Math.abs(x) > 180 ||
      Math.abs(y) > 85 ||
      a === null ||
      b === null ||
      b <= a ||
      cars.trim() === "" ||
      !Number.isFinite(n) ||
      n < 0 ||
      towards === undefined
    ) {
      bad.push(i + 1);
      return;
    }
    items.push({
      id: newId(),
      name: name.slice(0, 200),
      kind: k,
      lonlat: [x, y],
      towards_deg: k === "junction" ? null : towards,
      from_s: a,
      to_s: b,
      cars: n,
    });
  });
  const capped = items.length > MAX_COUNTS;
  if (capped) items.length = MAX_COUNTS;
  return { items, bad, capped };
}

/**
 * Purpose: a car matrix from CSV with the columns from (zone id), to (zone id) and cars an hour.
 * Output: the matrix's rows, and the rows that could not be read.
 */
export function parseMatrixCsv(
  text: string,
  name: string,
): Read<UploadedMatrix["rows"][number]> & {
  matrix: UploadedMatrix;
} {
  const items: UploadedMatrix["rows"] = [];
  const bad: number[] = [];
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  lines.forEach((raw, i) => {
    if (!raw.trim()) return;
    const [from = "", to = "", cars = ""] = csvFields(raw);
    const n = Number(cars.replace(/\s/g, ""));
    if (i === 0 && !Number.isFinite(n)) return;
    if (!from || !to || cars.trim() === "" || !Number.isFinite(n) || n < 0) {
      bad.push(i + 1);
      return;
    }
    if (n > 0 && from !== to) items.push([from.slice(0, 64), to.slice(0, 64), n]);
  });
  const capped = items.length > MAX_MATRIX_ROWS;
  if (capped) items.length = MAX_MATRIX_ROWS;
  return { items, bad, capped, matrix: { name: name.slice(0, 200), rows: items } };
}

/** A zone with its centre, as the matrix's rows name it. */
export interface ZoneCentre {
  id: string;
  lonlat: [number, number];
}

/**
 * Purpose: an uploaded matrix as the road run takes it: its zones (those the rows name that the project knows)
 * and its rows by zone index. Rows with an unknown zone are left out and counted.
 */
export function matrixForRun(
  m: UploadedMatrix,
  zones: readonly ZoneCentre[],
): { zones: ZoneCentre[]; trips: [number, number, number][]; unknown: number } {
  const known = new Map(zones.map((z) => [z.id, z]));
  const used = new Map<string, number>();
  const out: ZoneCentre[] = [];
  const index = (id: string) => {
    let i = used.get(id);
    if (i === undefined) {
      i = out.length;
      used.set(id, i);
      out.push(known.get(id)!);
    }
    return i;
  };
  const trips: [number, number, number][] = [];
  let unknown = 0;
  for (const [a, b, n] of m.rows) {
    if (!known.has(a) || !known.has(b)) {
      unknown++;
      continue;
    }
    trips.push([index(a), index(b), n]);
  }
  return { zones: out, trips, unknown };
}
