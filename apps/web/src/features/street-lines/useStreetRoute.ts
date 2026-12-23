import type { Map as MapLibreMap } from "maplibre-gl";
import { type Dispatch, type RefObject, type SetStateAction, useCallback, useEffect, useRef } from "react";
import { activeLanguage, tNow } from "../../i18n/i18n";
import { engineErrorText } from "../../i18n/engine";
import type { ConsoleKind } from "../../shell/messageConsole";
import type { depotGates } from "../depots/model";
import type { StopBuild } from "./LinePanel";
import {
  closedBySetups,
  keepRoutedLegs,
  lineBounds,
  type RouteSurroundings,
  type SavedPoint,
  type SavedStreetLine,
} from "./saved";
import { buildOf } from "./streetEditorDefaults";
import type { ProjectRules } from "./StreetLineEditor";
import { MIN_LOAD_ZOOM } from "./tiles";
import type { EngineLoader, LineView, RoutingRules, StreetEngine, VehicleProfile } from "./types";

type Setter<T> = Dispatch<SetStateAction<T>>;

/**
 * Purpose: the street line editor's engine: load it with the line's vehicle and rules, give it a saved line when
 * the planner first changes it (`hydrate`), apply each change and show the line it gives (`run`), move the map onto
 * a picked line, route a saved line again once every street under it has loaded, and route an out-of-date line
 * again when the GIS tab's street layouts close its streets. Inputs: the map, the engine loader and what the
 * editor holds of the line. Output: `run`. Side effects: loads and disposes of the engine, moves the map, and sets
 * the editor's state from what the engine gives.
 */
export function useStreetRoute({
  map,
  loadEngine,
  frame,
  onFramed,
  engine,
  savedRoute0,
  hydrated,
  pending,
  opened,
  named,
  projectRulesNow,
  gatesNow,
  applied,
  ready,
  lineLoaded,
  savedStale,
  setNote,
  setAsSaved,
  setView,
  setRoutedAround,
  setError,
  setProfile,
  setRules,
  setStatus,
  setWaiting,
  setStopFeatures,
  setStopAreas,
  setStopBuild,
  setDepotStops,
}: {
  map: MapLibreMap | null;
  loadEngine: EngineLoader;
  /** Whether the map moves onto the saved line when it opens. */
  frame: boolean;
  onFramed: (() => void) | undefined;
  engine: RefObject<StreetEngine | null>;
  /** The saved route shown as saved when the line opened, or null. */
  savedRoute0: SavedStreetLine | null;
  /** Whether the engine holds the line (a saved route shown as saved is given to it on the first change). */
  hydrated: RefObject<boolean>;
  /** The saved line still to be routed again once its streets have loaded. */
  pending: RefObject<SavedStreetLine | null>;
  /** The line the editor opened with. */
  opened: RefObject<SavedStreetLine | null>;
  /** Names the planner gave, by point id. */
  named: RefObject<Map<number, string>>;
  projectRulesNow: RefObject<ProjectRules | undefined>;
  /** The shared depot's gates now, as JSON. */
  gatesNow: RefObject<string>;
  /** What the engine last applied besides the line. */
  applied: RefObject<RouteSurroundings>;
  ready: boolean;
  /** Whether every street area under the line it opened with has loaded. */
  lineLoaded: boolean;
  /** Whether the saved route shown no longer matches what it depends on. */
  savedStale: boolean;
  setNote: (text: string | null, kind?: ConsoleKind) => void;
  setAsSaved: Setter<boolean>;
  setView: Setter<LineView>;
  setRoutedAround: Setter<RouteSurroundings>;
  setError: Setter<string | null>;
  setProfile: Setter<VehicleProfile | null>;
  setRules: Setter<RoutingRules | null>;
  setStatus: Setter<string | null>;
  setWaiting: Setter<boolean>;
  setStopFeatures: Setter<Record<number, string[]>>;
  setStopAreas: Setter<Record<number, number>>;
  setStopBuild: Setter<Record<number, StopBuild>>;
  setDepotStops: Setter<{ out?: number; in?: number }>;
}) {
  /**
   * Gives the engine the saved line, in order, with its names and depot: the route is worked out again. Output:
   * whether the engine numbered the points as the saved route shown (1, 2, 3…), so a change can follow.
   */
  const hydrate = useCallback(
    (e: StreetEngine): boolean => {
      hydrated.current = true;
      setAsSaved(false);
      const saved = savedRoute0;
      if (!saved) return true;
      let v = e.view();
      v = insertSavedPoints(e, saved, v);
      if (saved.depot) v = e.setDepot(saved.depot);
      else if (gatesNow.current && gatesNow.current !== "gone") {
        const g = JSON.parse(gatesNow.current) as ReturnType<typeof depotGates>;
        v = e.setDepotGates(g.exits, g.entrances);
        applied.current.gates = gatesNow.current;
      }
      return v.points.every((p, i) => p.id === i + 1);
    },
    // The saved line is the one the editor opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the saved line is the one the editor opened with
    [],
  );

  /**
   * Applies `f` to the engine and shows the line it gives. `edit`: a change the planner makes (a saved line
   * shown as saved goes to the engine first); otherwise a setting the engine keeps, while a saved route shown
   * stays as it is.
   */
  const run = useCallback(
    (f: (e: StreetEngine) => LineView, edit = true) => {
      const e = engine.current;
      if (!e) return;
      // The saved line is not in the engine yet (its streets have not loaded): it stays shown as saved.
      if (pending.current && pending.current.points.length > 0) {
        if (edit) setNote(tNow("street.waitingForStreets"), "system");
        else f(e);
        return;
      }
      try {
        if (!hydrated.current) {
          if (!edit) {
            f(e);
            return;
          }
          if (!hydrate(e)) {
            // The engine numbered the points otherwise: show the line it routed; the change is not applied.
            setView(e.view());
            setRoutedAround({ ...applied.current });
            return;
          }
        }
        setView(f(e));
        // A change shows the line as the engine routes it now, no longer as saved.
        if (edit) setAsSaved(false);
        setRoutedAround({ ...applied.current });
        setError(null);
      } catch (err) {
        setError(engineErrorText(err));
      }
    },
    [hydrate, setNote, applied, engine, hydrated, pending, setAsSaved, setError, setRoutedAround, setView],
  );

  useEffect(() => {
    let alive = true;
    loadEngine()
      .then((e) => {
        if (!alive) return e.dispose();
        // Streets, and the stops named after them, in the page's language where OSM has it (name:en).
        e.setLanguage?.(activeLanguage());
        engine.current = e;
        const saved = pending.current ?? opened.current;
        const p = saved?.profile ?? e.defaultProfile("bus");
        const r = { ...e.defaultRules(), ...saved?.rules, ...projectRulesNow.current };
        e.setSettings(p, r);
        setProfile(p);
        setRules(r);
        setStatus(null);
      })
      .catch((err) => setError(tNow("street.engineFailed", { error: engineErrorText(err) })));
    return () => {
      alive = false;
      engine.current?.dispose();
      engine.current = null;
    };
  }, [loadEngine, engine, opened, pending, projectRulesNow, setError, setProfile, setRules, setStatus]);

  // A saved line the planner picks opens with the map on it, close enough for its streets to load.
  const frameNow = useRef(frame);
  const framedNow = useRef(onFramed);
  framedNow.current = onFramed;
  useEffect(() => {
    const saved = pending.current;
    const b = saved && lineBounds(saved);
    if (!map || !b || !frameNow.current) return;
    map.fitBounds(
      [
        [b[0], b[1]],
        [b[2], b[3]],
      ],
      { padding: 60, duration: 0, maxZoom: 16 },
    );
    if (map.getZoom() < MIN_LOAD_ZOOM)
      map.jumpTo({ center: saved.points[0]?.lonlat ?? saved.depot!, zoom: MIN_LOAD_ZOOM });
    framedNow.current?.();
  }, [map, pending]);

  // Once streets have loaded, route the saved points again, in order, with their kinds, names and depot.
  // Only once every street under the line has loaded: a point is placed on the nearest street there is, so with
  // some areas not loaded it moved to another street, up to 140 m, and the line was saved so (B100).
  useEffect(() => {
    const saved = pending.current;
    if (!ready || !lineLoaded || !saved || !engine.current) return;
    pending.current = null;
    setWaiting(false);
    run((e) => {
      let v = e.view();
      // The names, facilities, loading areas, length and kerb height of the stops are kept by the new point ids.
      v = insertSavedPoints(e, saved, v, (id, p) => {
        if (p.name) named.current.set(id, p.name);
        if (p.features?.length) {
          const f = p.features;
          setStopFeatures((m) => ({ ...m, [id]: f }));
        }
        if (p.loading_areas) {
          const n = p.loading_areas;
          setStopAreas((m) => ({ ...m, [id]: n }));
        }
        const b = buildOf(p);
        if (b) setStopBuild((m) => ({ ...m, [id]: b }));
      });
      if (saved.depot) v = e.setDepot(saved.depot);
      const idAt = (i: number | undefined) => (i === undefined ? undefined : v.points[i]?.id);
      setDepotStops({ out: idAt(saved.depotStops.out), in: idAt(saved.depotStops.in) });
      // A leg whose streets are still missing keeps the route it was saved with, not a dashed straight line.
      return keepRoutedLegs(v, saved.view);
    });
  }, [
    ready,
    lineLoaded,
    run,
    engine,
    named,
    pending,
    setDepotStops,
    setStopAreas,
    setStopBuild,
    setStopFeatures,
    setWaiting,
  ]);

  // A saved route out of date because the GIS tab's street layouts now close streets it drives along (the
  // planner chose "Save anyway" there), or closed them when it was saved: once its streets have loaded it is
  // routed again, so the closed legs show their warnings and the way they went as red dashes, and the route is
  // saved. Any other out-of-date route stays shown as saved, with its notice, until the planner recalculates it.
  const closuresChecked = useRef(false);
  useEffect(() => {
    const e = engine.current;
    if (!ready || !lineLoaded || !savedStale || hydrated.current || closuresChecked.current || !e) return;
    closuresChecked.current = true;
    try {
      if (!hydrate(e)) {
        setView(e.view());
        setRoutedAround({ ...applied.current });
        return;
      }
      const v = e.view();
      // Routed again when the layouts close its streets now, or closed them when it was saved (a layout
      // undone since: the detour it was saved with is gone).
      if (closedBySetups(v) || (savedRoute0 && closedBySetups(savedRoute0.view))) {
        setView(v);
        setRoutedAround({ ...applied.current });
      } else {
        // Nothing closed: the engine forgets the line again, so streets that load later do not route it
        // and save it (only float noise would change), and the saved route stays shown as saved.
        e.clear();
        hydrated.current = false;
        setAsSaved(true);
      }
    } catch (err) {
      setError(engineErrorText(err));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the saved line is the one the editor opened with
  }, [ready, lineLoaded, savedStale, hydrate]);

  return { run };
}

/**
 * Purpose: give the engine a saved line's points in order, each with its kind, the name the planner gave and a
 * bay design. Inputs: the engine, the saved line, the view so far, and what to do with each point's new id.
 * Output: the view the engine gives after the last point.
 */
function insertSavedPoints(
  e: StreetEngine,
  saved: SavedStreetLine,
  v0: LineView,
  onPoint?: (id: number, p: SavedPoint) => void,
): LineView {
  let v = v0;
  saved.points.forEach((p, i) => {
    v = e.insertPoint(i, p.lonlat, p.kind);
    const id = v.points[i]?.id;
    if (id === undefined) return;
    onPoint?.(id, p);
    if (p.name) v = e.setName(id, p.name);
    if (p.design && p.design !== "curbside") v = e.setDesign(id, p.design);
  });
  return v;
}
