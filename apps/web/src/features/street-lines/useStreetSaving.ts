import { type RefObject, useEffect, useMemo, useRef } from "react";
import type { StopBuild } from "./LinePanel";
import type { Timing } from "./modes";
import { type BrtLayout, routeKey, type RouteSurroundings, routesMore, type SavedStreetLine } from "./saved";
import type { LineView, RoutingRules, StreetEngine, VehicleProfile } from "./types";
import type { ProjectRules } from "./StreetLineEditor";

/**
 * Purpose: save the street line the planner changes: its points with their kinds, names and stop settings, the
 * depot, the vehicle, the rules and the timing (short turns with the route the engine finds between their stops),
 * with the fingerprint of what the route was worked out from. Opening the line, routing it again as streets load
 * and the project's rules arriving are not changes; a route that more streets complete is saved too.
 * Inputs: what the editor holds of the line, as it opened and as it is now. Side effects: calls `onSave`.
 */
export function useStreetSaving({
  onSave,
  initial,
  savedRoute0,
  asSaved,
  routedAround,
  pending,
  projectRulesNow,
  engine,
  view,
  named,
  profile,
  rules,
  vehicle,
  timing,
  lineName,
  lineNote,
  lineColor,
  brtLayout,
  stopFeatures,
  stopAreas,
  stopBuild,
  depotId,
  depotAuto,
  depotStops,
  deadRuns,
}: {
  onSave: ((line: SavedStreetLine) => void) | undefined;
  /** The line the editor opened with. */
  initial: SavedStreetLine | null;
  /** The saved route shown as saved when the line opened, or null. */
  savedRoute0: SavedStreetLine | null;
  /** Whether the saved route still shows as saved. */
  asSaved: boolean;
  /** What the route shown was worked out with besides the line. */
  routedAround: RouteSurroundings;
  /** The saved line still to be routed again; nothing is saved before. */
  pending: RefObject<SavedStreetLine | null>;
  /** The project's street rules now. */
  projectRulesNow: RefObject<ProjectRules | undefined>;
  engine: RefObject<StreetEngine | null>;
  view: LineView;
  /** Names the planner gave, by point id. */
  named: RefObject<Map<number, string>>;
  profile: VehicleProfile | null;
  rules: RoutingRules | null;
  vehicle: string | null;
  timing: Timing;
  lineName: string;
  lineNote: string | undefined;
  lineColor: string | null;
  brtLayout: BrtLayout;
  stopFeatures: Record<number, string[]>;
  stopAreas: Record<number, number>;
  stopBuild: Record<number, StopBuild>;
  depotId: string | null;
  depotAuto: boolean;
  depotStops: { out?: number; in?: number };
  deadRuns: NonNullable<SavedStreetLine["deadRuns"]>;
}): void {
  // Save what the planner changed: points, kinds, names, depot, settings and timing. The route goes along
  // for the journey planner, but routing again on its own (new streets loaded) is not a change to save.
  const saveTo = useRef(onSave);
  saveTo.current = onSave;
  const drawn = useRef(initial !== null);
  const latestView = useRef(view);
  latestView.current = view;
  const ids = new Map(view.points.map((p, i) => [p.id, i]));
  // The short turns with the route between their two stops, as the engine routes it on the streets loaded (the
  // route saved before while it cannot).
  const routedTiming = useMemo(() => {
    const e = engine.current;
    if (!timing.shortTurns?.length) return timing;
    const shortTurns = timing.shortTurns.map((s) => {
      const from = view.points[s.turnAt]?.id;
      const to = view.points[s.backFrom]?.id;
      const leg = e?.turnLeg && from !== undefined && to !== undefined ? e.turnLeg(from, to) : null;
      if (!leg) return s;
      return {
        ...s,
        route: {
          coords: leg.coords,
          length_m: Math.round(leg.length_m),
          time_s: Math.round(leg.time_s),
          status: leg.status,
          ...(leg.status !== "ok" ? { message: leg.message, message_msg: leg.message_msg ?? null } : {}),
        },
      };
    });
    return { ...timing, shortTurns };
  }, [engine, timing, view]);
  const drawnNow: Omit<SavedStreetLine, "view" | "routedWith"> | null =
    profile && rules
      ? {
          name: lineName,
          ...(lineNote ? { note: lineNote } : {}),
          ...(lineColor ? { color: lineColor } : {}),
          ...(profile.mode === "brt" && Object.keys(brtLayout).length ? { brt: brtLayout } : {}),
          profile,
          vehicle,
          rules,
          timing: routedTiming,
          points: view.points.map((p) => ({
            lonlat: p.lonlat,
            kind: p.kind,
            name: named.current.get(p.id) ?? null,
            ...(p.kind !== "via" && stopFeatures[p.id]?.length ? { features: stopFeatures[p.id] } : {}),
            ...(p.kind !== "via" && p.design === "bay" ? { design: p.design } : {}),
            ...(p.kind !== "via" && stopAreas[p.id] ? { loading_areas: stopAreas[p.id] } : {}),
            ...(p.kind !== "via" ? stopBuild[p.id] : {}),
          })),
          depot: depotId ? null : view.depot,
          ...(depotId ? { depotId } : {}),
          ...(depotAuto ? { depotAuto: true } : {}),
          depotStops: {
            ...(depotStops.out !== undefined && ids.has(depotStops.out) && { out: ids.get(depotStops.out) }),
            ...(depotStops.in !== undefined && ids.has(depotStops.in) && { in: ids.get(depotStops.in) }),
          },
          ...(deadRuns.length ? { deadRuns } : {}),
        }
      : null;
  // The route goes with the fingerprint of what it was worked out from: as saved while the saved route shows.
  const saved: Omit<SavedStreetLine, "view"> | null = drawnNow && {
    ...drawnNow,
    routedWith: asSaved && savedRoute0 ? savedRoute0.routedWith : routeKey(drawnNow, routedAround),
  };
  const savedKey = saved && pending.current === null ? JSON.stringify(saved) : null;
  const lastKey = useRef<string | null>(null);
  // The line as it opened, without the fingerprint of its route, until the first save since opening.
  const openedAs = useRef<Omit<SavedStreetLine, "view"> | null>(null);
  // The route as last saved; streets that load later and find more of it save it again.
  const savedRoute = useRef(initial?.view ?? null);
  useEffect(() => {
    if (!savedKey || savedKey === lastKey.current) return;
    const first = lastKey.current === null;
    lastKey.current = savedKey;
    const line = JSON.parse(savedKey) as Omit<SavedStreetLine, "view">;
    drawn.current ||= line.points.length > 0 || line.depot !== null || !!line.depotId;
    // The line without its route's fingerprint and the rules the project sets, which apply to every line, replace
    // the line's own value or the engine's default, and may arrive after the line opened: neither is a change of
    // the line (Webtop retest 14 Dec: the engine's default stop_junction_clearance_m gave way to the project's).
    const content = (l: Omit<SavedStreetLine, "view">) =>
      JSON.stringify({
        ...l,
        rules: Object.fromEntries(
          Object.entries(l.rules).filter(([k]) => !(k in (projectRulesNow.current ?? {}))),
        ),
        routedWith: null,
        // Worked out again from the streets loaded: saved with the line, but not a change of it.
        deadRuns: null,
      });
    // Opening the tool is not a change; the first state after opening is only saved for a new drawing, for a
    // line that was never routed (one made from an imported GTFS route), or for a line saved before routes had
    // a fingerprint (routed again on opening, and saved so it opens as saved from then on). A line saved before
    // routes were drawn in their lane is drawn in its lane on opening but saved only with the planner's first
    // change (O17, Homlo 14 Dec: "Save only on my first edit").
    if (first && initial !== null && initial.view.points.length > 0 && initial.routedWith) {
      openedAs.current = line;
      return;
    }
    // Routed again as the streets around it load, or given the project's rules, with nothing of the line itself
    // changed, is not a change either: a fuller route is saved by the effect below (O17: opening Line 2 saved it,
    // v1 to v2, with the project's new stop_junction_clearance_m).
    if (openedAs.current && content(line) === content(openedAs.current)) return;
    openedAs.current = null;
    if (drawn.current) {
      savedRoute.current = latestView.current;
      saveTo.current?.({ ...line, view: latestView.current });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- saved when the line's content changes; `initial` is the line the editor opened with
  }, [savedKey]);

  // Tables, costs and the appraisal read the saved route, so a route that more streets complete is saved
  // too, not only the planner's changes. A route with parts still missing never replaces a fuller one.
  useEffect(() => {
    const before = savedRoute.current;
    const better = before && routesMore(view, before);
    if (!lastKey.current || lastKey.current !== savedKey || !better) return;
    savedRoute.current = view;
    saveTo.current?.({ ...(JSON.parse(lastKey.current) as Omit<SavedStreetLine, "view">), view });
  }, [view, savedKey]);
}
