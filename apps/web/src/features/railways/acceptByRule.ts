import { acceptFindings } from "./doc";
import type { AcceptAt, IssueView, Network } from "./types";

/** A box on the map: [west, south, east, north] in degrees. */
export type LonLatBox = [number, number, number, number];

/**
 * Purpose: the findings of one rule (the engine message key, such as rail.alignment.radius_below_recommended) that
 * can still be accepted, within the box when one is given (Syria plan B2: accept them all with one reason).
 * Output: their accept fields, in the findings' order.
 */
export function acceptableOfRule(
  issues: readonly IssueView[],
  key: string,
  within?: LonLatBox | null,
): AcceptAt[] {
  const out: AcceptAt[] = [];
  for (const i of issues) {
    if (!i.accept || i.accepted !== undefined || i.msg?.key !== key) continue;
    if (within) {
      if (!i.at) continue;
      const [lon, lat] = i.at;
      if (lon < within[0] || lat < within[1] || lon > within[2] || lat > within[3]) continue;
    }
    out.push(i.accept);
  }
  return out;
}

/**
 * Purpose: accept every finding of one rule that can still be accepted, within the box when one is given, all with
 * one reason, as one change of the drawing (one save). Output: the drawing and how many were accepted; the drawing
 * as it was when none were.
 */
export function acceptByRule(
  doc: Network,
  issues: readonly IssueView[],
  key: string,
  reason: string,
  within?: LonLatBox | null,
): { doc: Network; count: number } {
  const why = reason.trim();
  const found = acceptableOfRule(issues, key, within);
  if (!why || !found.length) return { doc, count: 0 };
  return {
    doc: acceptFindings(
      doc,
      found.map((a) => ({ ...a, reason: why })),
    ),
    count: found.length,
  };
}

/** The key of the error that stands for many tight curves of one track (crates/rail-design findings.rs). */
export const TIGHT_CURVES_KEY = "rail.alignment.radius_below_minimum_many";

/**
 * Purpose: accept the tight curves counted in a track's grouped error (TIGHT_CURVES_KEY) that can still be accepted,
 * within the box when one is given, all with one reason, as one change of the drawing (one save); the grouped error
 * then goes. Output: the drawing and how many were accepted; the drawing as it was when none were.
 */
export function acceptGroupedCurves(
  doc: Network,
  issues: readonly IssueView[],
  track: number,
  reason: string,
  within?: LonLatBox | null,
): { doc: Network; count: number } {
  const why = reason.trim();
  const found = groupedCurvesOf(issues, track, within);
  if (!why || !found.length) return { doc, count: 0 };
  return {
    doc: acceptFindings(
      doc,
      found.map((a) => ({ ...a, reason: why })),
    ),
    count: found.length,
  };
}

/** Purpose: the accept fields of a track's grouped tight curves not accepted yet, within the box when given. */
export function groupedCurvesOf(
  issues: readonly IssueView[],
  track: number,
  within?: LonLatBox | null,
): AcceptAt[] {
  const out: AcceptAt[] = [];
  for (const i of issues) {
    if (!i.grouped || !i.accept || i.accepted !== undefined || i.ref_id !== track) continue;
    if (within) {
      if (!i.at) continue;
      const [lon, lat] = i.at;
      if (lon < within[0] || lat < within[1] || lon > within[2] || lat > within[3]) continue;
    }
    out.push(i.accept);
  }
  return out;
}
