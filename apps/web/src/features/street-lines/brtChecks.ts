/**
 * The BRT corridor as a design rule of the Checks panel (the BRT Standard): a BRT line whose busway runs along the
 * kerbs, where turning and parking traffic and deliveries get in its way, and one whose stations have no passing
 * lane, so a bus standing at the platform holds up the buses behind it and express services cannot overtake.
 */
import type { StreetLinesDoc } from "./saved";

/** A BRT line laid out against the BRT Standard's advice. */
export interface BrtFinding {
  line: string;
  issue: "side_running" | "no_passing_lanes";
}

/**
 * Purpose: the BRT corridor findings of the project's BRT lines.
 * Inputs: the saved street lines. Output: the findings, in line order.
 */
export function brtFindings(streetLines: StreetLinesDoc | null | undefined): BrtFinding[] {
  const out: BrtFinding[] = [];
  for (const [i, l] of (streetLines?.lines ?? []).entries()) {
    if (l.profile.mode !== "brt") continue;
    const line = l.name || `${i + 1}`;
    if (l.brt?.running === "side") out.push({ line, issue: "side_running" });
    if (!l.brt?.passing_lanes) out.push({ line, issue: "no_passing_lanes" });
  }
  return out;
}
