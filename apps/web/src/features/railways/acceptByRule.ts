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
