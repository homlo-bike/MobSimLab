// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Triple } from "../benefits/params";
import { ACCESS_BY_BAND, ACCESS_LIMIT } from "./equity";

type LonLat = [number, number];

/** What the appraisal hands the zone map (#315): the demand run's zones and how to scale them. */
export interface ZoneMapInput {
  /** The demand run's zones: users' benefit of a weekday by home zone. */
  zones: readonly { id?: string; lonlat: LonLat; people: number; benefit: number }[];
  /** Days a year the weekday benefit counts for, weighted by each line's share of the benefit. */
  days: number;
  /**
   * Low and high against the medium: the 10th and 90th percentile of the users' benefit in the appraisal's
   * draws over its 50th, so the map moves with the appraisal's own range ([low, 1, high]).
   */
  k: Triple;
  /** The currency of the demand run. */
  currency: string | null;
  /** Income band of each zone by id (1 lowest to 5, null: no income set), as in who gains (#306). */
  bands: Readonly<Record<string, number | null>>;
}

/** The access result's zones and what each reaches before and after the scenario (#287). */
export interface ZoneAccess {
  zones: readonly { id: string; ring: LonLat[] }[];
  before: readonly Record<string, readonly number[]>[];
  after: readonly Record<string, readonly number[]>[];
}

export const ZONE_MEASURES = ["benefit", "perResident", ...ACCESS_BY_BAND] as const;
export type ZoneMeasure = (typeof ZONE_MEASURES)[number];

/** One zone on the map. */
export interface ZoneMapValue {
  id: string;
  ring: LonLat[];
  people: number;
  /** The measure's value; null where the zone has none (no access result, or no residents for per resident). */
  value: number | null;
  band: number | null;
}

/**
 * Purpose: each demand zone's value of one measure: the users' benefit a year (total or per resident) at the
 * low, medium or high case, or the gain in jobs, schools or hospitals reachable within 45 minutes.
 * Inputs: the appraisal's zones and scale, the zones' outlines by id, the access result (or null), the measure
 * and the case (0 low, 1 medium, 2 high). Output: the zones with an outline. Pure.
 */
export function zoneMapValues(
  input: ZoneMapInput,
  rings: ReadonlyMap<string, LonLat[]>,
  access: ZoneAccess | null,
  measure: ZoneMeasure,
  at: 0 | 1 | 2,
): ZoneMapValue[] {
  const reach = new Map<
    string,
    { before?: Record<string, readonly number[]>; after?: Record<string, readonly number[]> }
  >();
  access?.zones.forEach((z, i) => reach.set(z.id, { before: access.before[i], after: access.after[i] }));
  const out: ZoneMapValue[] = [];
  for (const z of input.zones) {
    if (!z.id) continue;
    const ring = rings.get(z.id);
    if (!ring || ring.length < 4) continue;
    const year = z.benefit * input.days * input.k[at];
    let value: number | null;
    if (measure === "benefit") value = year;
    else if (measure === "perResident") value = z.people > 0 ? year / z.people : null;
    else {
      const r = reach.get(z.id);
      const of = (x: Record<string, readonly number[]> | undefined) => x?.[measure]?.[ACCESS_LIMIT];
      const b = of(r?.before);
      const a = of(r?.after);
      value = a === undefined || b === undefined ? null : a - b;
    }
    out.push({ id: z.id, ring, people: z.people, value, band: input.bands[z.id] ?? null });
  }
  return out;
}

/**
 * Purpose: the legend's classes: the upper bounds of five classes of the positive values, each holding about a
 * fifth of the zones with a gain (quantiles), so a few large values do not flatten the rest.
 * Inputs: the values. Output: up to five increasing bounds; empty when no value is above 0. Pure.
 */
export function gainClasses(values: readonly (number | null)[]): number[] {
  const pos = values.filter((v): v is number => v !== null && v > 0).sort((a, b) => a - b);
  if (!pos.length) return [];
  const bounds: number[] = [];
  for (let q = 1; q <= 5; q++) {
    const v = pos[Math.min(pos.length - 1, Math.ceil((q * pos.length) / 5) - 1)]!;
    if (!bounds.length || v > bounds[bounds.length - 1]!) bounds.push(v);
  }
  return bounds;
}

/**
 * Purpose: a value's class: -1 for a loss, 0 for no change, else 1 to the number of bounds.
 * Inputs: the value and the bounds from `gainClasses`. Output: the class, or null for no value. Pure.
 */
export function classOf(v: number | null, bounds: readonly number[]): number | null {
  if (v === null || !Number.isFinite(v)) return null;
  if (v < 0) return -1;
  if (v === 0 || !bounds.length) return 0;
  const i = bounds.findIndex((b) => v <= b);
  return (i < 0 ? bounds.length - 1 : i) + 1;
}

/**
 * Purpose: the zone map's scale from the appraisal: days a year weighted by each line's weekday benefit, and
 * the users' benefit's low and high against its medium in the draws.
 * Inputs: the lines' weekday benefit and days a year, the users' benefit percentiles of all lines.
 * Output: days and the factors, or null without a weekday benefit. Pure.
 */
export function zoneScale(
  lines: readonly { userDay: number | null; days: number }[],
  user: Triple,
): { days: number; k: Triple } | null {
  const w = lines.reduce((s, l) => s + Math.max(0, l.userDay ?? 0), 0);
  if (!(w > 0)) return null;
  const days = lines.reduce((s, l) => s + Math.max(0, l.userDay ?? 0) * l.days, 0) / w;
  const k: Triple = user[1] > 0 ? [user[0] / user[1], 1, user[2] / user[1]] : [1, 1, 1];
  return { days, k };
}
