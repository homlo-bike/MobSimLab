import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { closestDepot, depotFit, depotGates, type FitProblem } from "../depots/model";
import type { SavedDepot } from "../depots/types";
import type { Timing } from "./modes";
import type { RouteSurroundings, SavedStreetLine } from "./saved";
import type { LineView, RoutingRules, StreetEngine, VehicleProfile } from "./types";

/** Applies a change to the street engine and shows the line it gives (the editor's `run`). */
export type RunOnEngine = (f: (e: StreetEngine) => LineView, edit?: boolean) => void;

/**
 * Purpose: why a depot cannot take the line's vehicle (null: it can, or the vehicle is not known yet).
 * Inputs: the depot, the line's vehicle profile and its catalogue vehicle.
 */
export function depotProblem(
  d: SavedDepot,
  profile: VehicleProfile | null,
  vehicle: string | null,
): FitProblem {
  return profile ? depotFit(d, { profile, vehicle }) : null;
}

/**
 * Purpose: the street line's depot runs: a shared depot's gates given to the engine again whenever they change,
 * the dead run on the streets from each depot the vehicle fits, and with "Auto" the depot step's choice (or the
 * closest depot without the step). Inputs: the engine and what the editor holds of the line and its depot.
 * Output: the dead runs, saved with the line. Side effects: changes the engine's depot and the line's depot id,
 * and asks the depot step.
 */
export function useStreetDepots({
  engine,
  ready,
  pending,
  applied,
  run,
  gatesKey,
  profile,
  vehicle,
  rules,
  timing,
  lineName,
  view,
  depots,
  depotId,
  setDepotId,
  depotAuto,
  pickDepot,
}: {
  engine: RefObject<StreetEngine | null>;
  ready: boolean;
  /** The saved line still to be routed again; the gates wait for it. */
  pending: RefObject<SavedStreetLine | null>;
  /** What the engine last applied besides the line. */
  applied: RefObject<RouteSurroundings>;
  run: RunOnEngine;
  /** The shared depot's gates as JSON, "gone" for a deleted depot, "" for none. */
  gatesKey: string;
  profile: VehicleProfile | null;
  vehicle: string | null;
  rules: RoutingRules | null;
  timing: Timing;
  lineName: string;
  view: LineView;
  depots: readonly SavedDepot[];
  depotId: string | null;
  setDepotId: Dispatch<SetStateAction<string | null>>;
  depotAuto: boolean;
  pickDepot: ((line: Omit<SavedStreetLine, "routedWith">) => Promise<string | null>) | undefined;
}) {
  // A shared depot: the depot runs start at its exit gates and end at its entrance gates, again whenever
  // the depot's gates change. A depot deleted from the project leaves the line without depot runs.
  useEffect(() => {
    if (!ready || pending.current || !gatesKey) return;
    applied.current.gates = gatesKey;
    if (gatesKey === "gone") run((e) => e.clearDepot(), false);
    else {
      const g = JSON.parse(gatesKey) as ReturnType<typeof depotGates>;
      run((e) => e.setDepotGates(g.exits, g.entrances), false);
    }
  }, [gatesKey, ready, run, pending, applied]);

  // The dead run on the streets from each depot the line's vehicle fits, for the depot step to choose the line's
  // depot by (a depot near in a straight line can be far by road). Again when the line, its terminals' streets
  // or the depots change.
  const deadRuns = useMemo(() => {
    const e = engine.current;
    if (!ready || !profile || !e?.depotDeadRuns || !view.points.some((p) => p.kind !== "via")) return [];
    const fit = depots
      .filter((d) => depotProblem(d, profile, vehicle) === null)
      .map((d) => ({ id: d.id, exits: depotGates(d).exits }))
      .filter((d) => d.exits.length > 0);
    if (!fit.length) return [];
    const runs = e.depotDeadRuns(fit);
    return fit.flatMap((d, i) => {
      const m = runs[i]?.length_m;
      return typeof m === "number" ? [{ depot: d.id, exits: d.exits, m: Math.round(m) }] : [];
    });
  }, [engine, ready, profile, vehicle, depots, view]);

  // "Auto": the depot step's choice (every check, room, the shortest dead run, keeping the line's depot while
  // it has room); without the step, the closest depot the line's vehicle fits, to its first end stop.
  const closest = useMemo(() => {
    if (!depotAuto || !profile) return null;
    const from = (view.points.find((p) => p.kind === "end_stop") ?? view.points[0])?.lonlat;
    if (!from) return null;
    return closestDepot(
      depots.filter((d) => depotProblem(d, profile, vehicle) === null),
      from,
    );
  }, [depotAuto, profile, vehicle, depots, view.points]);
  const [stepPick, setStepPick] = useState<{ key: string; id: string | null } | null>(null);
  const pickInput =
    depotAuto && profile && rules && pickDepot
      ? {
          name: lineName,
          profile,
          vehicle,
          rules,
          timing,
          points: view.points.map((p) => ({ lonlat: p.lonlat, kind: p.kind, name: null })),
          depot: null,
          depotId,
          depotAuto: true,
          depotStops: {},
          view,
          ...(deadRuns.length ? { deadRuns } : {}),
        }
      : null;
  // The step reads the line's vehicles (its timetable) and terminals, and the depots.
  const pickKey = pickInput
    ? JSON.stringify([
        profile?.mode,
        profile?.length_m,
        vehicle,
        timing,
        view.points.filter((p) => p.kind === "end_stop").map((p) => p.lonlat),
        view.points.length > 1,
        depots,
        deadRuns,
      ])
    : null;
  const pickNow = useRef(pickInput);
  pickNow.current = pickInput;
  useEffect(() => {
    if (!pickKey || !pickDepot || !pickNow.current) return;
    let live = true;
    pickDepot(pickNow.current)
      .then((id) => live && setStepPick({ key: pickKey, id }))
      .catch(() => live && setStepPick({ key: pickKey, id: closest }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key holds what the step reads
  }, [pickKey]);
  // Until the step answers, the line keeps the depot it has (no back and forth with the closest one).
  const autoPick = pickDepot ? (stepPick ? stepPick.id : depotId) : closest;
  useEffect(() => {
    if (!depotAuto || !profile || autoPick === depotId) return;
    if (autoPick === null && view.points.length === 0) return;
    setDepotId(autoPick);
    if (autoPick === null) run((e) => e.clearDepot(), false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows the pick; `depotId` is what it changes
  }, [autoPick, depotAuto]);
  return deadRuns;
}
