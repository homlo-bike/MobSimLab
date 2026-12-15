import type { CheckFix } from "../../shell/checks";
import type { EngineMsg } from "../../i18n/engine";
import type { LineView, LonLat } from "./types";

/** Texts of the street line fixes, in the app language. */
export interface StreetFixTexts {
  moveTo: (street: string) => string;
  moveBack: (distance: string) => string;
}

/** A metre past the junction rule, so the moved stop is clear of it and not on its edge. */
const SPARE_M = 2;

/** Purpose: a length argument of an engine message ("30 m") as metres, or null. */
function metresArg(msg: EngineMsg | null | undefined, name: string): number | null {
  const v = msg?.args?.[name];
  if (typeof v !== "string") return null;
  const m = /^([0-9]+(?:\.[0-9]+)?)\s*m$/.exec(v.trim());
  return m ? Number(m[1]) : null;
}

/** Purpose: the distance between two places in metres (equirectangular, fine over a street's length). */
function metresBetween(a: LonLat, b: LonLat): number {
  const k = Math.PI / 180;
  const x = (b[0] - a[0]) * k * Math.cos(((a[1] + b[1]) / 2) * k);
  const y = (b[1] - a[1]) * k;
  return Math.hypot(x, y) * 6_371_000;
}

/**
 * Purpose: the place a given length back from the end of a route, along it; the route's start when it is shorter.
 * Inputs: the route's coordinates, start to end, and the length in metres. Output: the place.
 */
export function backAlong(coords: LonLat[], metres: number): LonLat | null {
  if (coords.length === 0) return null;
  let left = metres;
  for (let i = coords.length - 1; i > 0; i--) {
    const b = coords[i]!;
    const a = coords[i - 1]!;
    const d = metresBetween(a, b);
    if (d >= left && d > 0) {
      const f = left / d;
      return [b[0] + (a[0] - b[0]) * f, b[1] + (a[1] - b[1]) * f];
    }
    left -= d;
  }
  return coords[0]!;
}

/**
 * Purpose: the fix of a street line check about one of its points: a stop the street layout serves from
 * another street is moved there, and a stop just before a junction is moved back along the route until it is
 * clear of it. Inputs: the engine message and point of the check, the line, a way to move a point, the texts.
 * Output: the fixes, none for other checks. Side effects: none until a fix runs.
 */
export function streetCheckFix(
  msg: EngineMsg | null | undefined,
  point: number | undefined,
  view: LineView,
  movePoint: (id: number, to: LonLat) => void,
  tx: StreetFixTexts,
): CheckFix[] {
  const p = point !== undefined ? view.points.find((q) => q.id === point) : undefined;
  if (!msg || !p) return [];
  if (msg.key === "street.line.stop_moved") {
    const to = msg.args?.to;
    return typeof to === "string" ? [{ label: tx.moveTo(to), run: () => movePoint(p.id, p.lonlat) }] : [];
  }
  if (msg.key === "street.line.stop_near_junction") {
    const d = metresArg(msg, "distance");
    const limit = metresArg(msg, "limit");
    const leg = view.legs.find((l) => l.to === p.id && l.coords.length > 1);
    if (d === null || limit === null || !leg) return [];
    const back = Math.ceil(limit - d + SPARE_M);
    const to = backAlong(leg.coords, back);
    return to ? [{ label: tx.moveBack(`${back} m`), run: () => movePoint(p.id, to) }] : [];
  }
  return [];
}
