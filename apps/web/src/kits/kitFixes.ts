import type { CheckFix } from "../shell/checks";
import type { Issue, SpanView, TowerInput } from "./types";

/** Purpose: the number a check's value holds, such as 2 of "2" (NaN when there is none). */
const numArg = (i: Issue, name: string) => {
  const v = i.msg?.args?.[name];
  return typeof v === "string" ? Number(v) : NaN;
};

/** What a cable car check's fix can do in its editor. */
export interface SpanFixActions {
  /** Sets a section's own towers (positions from the section's first station). */
  setTowers: (section: number, towers: TowerInput[]) => void;
  selectStation: (station: number) => void;
}

/**
 * Purpose: the fixes under a cable car check (K1, K2, K5, K6 of the checks list): a span too long gets a tower in
 * its middle, a cabin too near the ground a tower where it is lowest, a station turning too much or too near the
 * next is picked. Adding a tower turns the section's towers into the planner's own, at the same places.
 * Inputs: the check, the line's latest view, the system's tower height, the editor's actions and the texts.
 */
export function spanIssueFixes(
  i: Issue,
  view: SpanView,
  towerHeight: number,
  a: SpanFixActions,
  tx: { addTower: string; selectStation: string },
): CheckFix[] {
  const s = i.section;
  const sec = s !== undefined ? view.sections[s] : undefined;
  const addAt = (at: number): CheckFix[] =>
    sec && s !== undefined
      ? [
          {
            label: tx.addTower,
            run: () =>
              a.setTowers(
                s,
                [
                  ...sec.towers.map((t) => ({ at_m: t.at_m, height_m: t.height_m })),
                  { at_m: Math.round(at), height_m: towerHeight },
                ].sort((p, q) => p.at_m - q.at_m),
              ),
          },
        ]
      : [];
  if (i.code === "span.too_long" && sec) {
    const sup = [0, ...sec.towers.map((t) => t.at_m).sort((p, q) => p - q), sec.length_m];
    const k = numArg(i, "span") - 1;
    if (!(k >= 0 && k < sup.length - 1)) return [];
    return addAt((sup[k]! + sup[k + 1]!) / 2);
  }
  if ((i.code === "clearance.min" || i.code === "clearance.recommended") && sec && s !== undefined) {
    const base = view.stations[s]?.at_m ?? 0;
    let low: { at: number; clear: number } | null = null;
    for (const p of view.profile) {
      const at = p.at_m - base;
      if (at <= 1 || at >= sec.length_m - 1) continue;
      const clear = p.cabin_m - (p.ground_m + p.obstacle_m);
      if (!low || clear < low.clear) low = { at, clear };
    }
    return low ? addAt(low.at) : [];
  }
  if (i.code === "station.angle" && i.station !== undefined) {
    const st = i.station;
    return [{ label: tx.selectStation, run: () => a.selectStation(st) }];
  }
  if (i.code === "section.short" && s !== undefined) {
    // The station at the far end, unless it ends the line.
    const st = s + 1 < view.stations.length - 1 ? s + 1 : s;
    return [{ label: tx.selectStation, run: () => a.selectStation(st) }];
  }
  return [];
}

/**
 * Purpose: the fixes under a ferry check (K13, K14): remove the calls at a pier that no longer exists, or the second
 * of two calls in a row at the same pier. Inputs: the check, the number of piers, the calls' piers, a function that
 * keeps the calls for which it returns true, and the text.
 */
export function waterIssueFixes(
  i: Issue,
  piers: number,
  calls: readonly { pier: number }[],
  keepCalls: (keep: (call: number) => boolean) => void,
  tx: { removeCall: string },
): CheckFix[] {
  if (i.code === "call.unknown_pier" && calls.some((c) => c.pier >= piers))
    return [{ label: tx.removeCall, run: () => keepCalls((k) => (calls[k]?.pier ?? 0) < piers) }];
  if (i.code === "leg.same_pier" && i.section !== undefined) {
    // The leg's index counts the calls at piers that still exist.
    const known = calls.flatMap((c, k) => (c.pier < piers ? [k] : []));
    const second = known[i.section + 1];
    if (second === undefined) return [];
    return [{ label: tx.removeCall, run: () => keepCalls((k) => k !== second) }];
  }
  return [];
}

/**
 * Purpose: the fix under a service zone check (K16): set the fleet to the vehicles needed, when the fleet is too
 * small for the requests or busier than the target. Inputs: the check, the editor's setter and the text.
 */
export function zoneIssueFixes(
  i: Issue,
  setFleet: (n: number) => void,
  tx: { setFleet: (n: number) => string },
): CheckFix[] {
  if (i.code !== "zone.fleet_short" && i.code !== "zone.busy") return [];
  const n = numArg(i, "needed");
  return Number.isFinite(n) && n > 0 ? [{ label: tx.setFleet(n), run: () => setFleet(n) }] : [];
}
