import type { Map as MapLibreMap } from "maplibre-gl";
import { type Dispatch, type RefObject, type SetStateAction, useEffect, useRef, useState } from "react";
import { tNow } from "../../i18n/i18n";
import type { JunctionSetup, StreetSetup } from "../street-setup/types";
import { keepRoutedLegs, lineTiles, type RouteSurroundings, type SavedStreetLine } from "./saved";
import { MAIN_BATCH } from "./streetEditorDefaults";
import type { ProjectRules } from "./StreetLineEditor";
import { MIN_LOAD_ZOOM, tilesFor } from "./tiles";
import type {
  CorridorTiles,
  DelayShares,
  JunctionWaits,
  RoutingRules,
  StreetEngine,
  TileFetcher,
  VehicleProfile,
} from "./types";
import type { RunOnEngine } from "./useStreetDepots";

type Setter<T> = Dispatch<SetStateAction<T>>;

/**
 * Purpose: what the street line's route runs through, given to the engine: the GIS tab's street setups and
 * junctions with their waits, the project's delays in traffic, the street tiles (on screen whenever the map stops
 * moving, under the line, and the corridors' main roads in the background), the railway tool's level crossings
 * and the project's street rules. Inputs: the map, the engine, `run`, the tile sources and what the route depends
 * on as JSON. Output: whether the map is too far out to load streets. Side effects: fetches tiles, feeds the
 * engine, and sets the editor's loading state.
 */
export function useStreetSurroundings({
  map,
  engine,
  run,
  initial,
  fetchTile,
  fetchMain,
  applied,
  allLineTiles,
  profile,
  rules,
  setupsJson,
  delaysJson,
  junctionsKey,
  junctionsJson,
  waitsJson,
  topologyText,
  crossingsKey,
  projectRulesKey,
  setReady,
  setLineLoaded,
  setStatus,
  setStatusFailed,
  setRules,
}: {
  map: MapLibreMap | null;
  engine: RefObject<StreetEngine | null>;
  run: RunOnEngine;
  /** The line the editor opened with. */
  initial: SavedStreetLine | null;
  fetchTile: TileFetcher;
  fetchMain: () => Promise<CorridorTiles>;
  /** What the engine last applied besides the line. */
  applied: RefObject<RouteSurroundings>;
  /** The street areas under the line it opened with. */
  allLineTiles: RefObject<string[]>;
  profile: VehicleProfile | null;
  rules: RoutingRules | null;
  setupsJson: string;
  delaysJson: string;
  junctionsKey: string;
  junctionsJson: string;
  waitsJson: string;
  topologyText: string;
  crossingsKey: string;
  projectRulesKey: string;
  setReady: Setter<boolean>;
  setLineLoaded: Setter<boolean>;
  setStatus: Setter<string | null>;
  setStatusFailed: Setter<boolean>;
  setRules: Setter<RoutingRules | null>;
}): boolean {
  // Street setups from the GIS tab: bus lanes and separation change running times and checks.
  useEffect(() => {
    if (!profile) return;
    applied.current.setups = setupsJson;
    run((e) => e.setStreetSetups(JSON.parse(setupsJson) as StreetSetup[]), false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the profile first exists, not on each change of it
  }, [setupsJson, profile !== null, run]);

  // The project's delays in traffic: running times on main roads and in painted bus lanes.
  useEffect(() => {
    if (!profile || !delaysJson) return;
    applied.current.delays = delaysJson;
    run(
      (e) => (e.setDelayShares ? e.setDelayShares(JSON.parse(delaysJson) as DelayShares) : e.view()),
      false,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the profile first exists, not on each change of it
  }, [delaysJson, profile !== null, run]);

  // Junctions from the GIS tab and the waits at them: lights, stop signs and zebras on the line add to its times.
  useEffect(() => {
    if (!profile || !junctionsKey) return;
    applied.current.junctions = junctionsKey;
    run((e) => {
      if (e.setJunctionWaits) e.setJunctionWaits(JSON.parse(waitsJson) as JunctionWaits);
      return e.setJunctions ? e.setJunctions(JSON.parse(junctionsJson) as JunctionSetup[]) : e.view();
    }, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the profile first exists, not on each change of it
  }, [junctionsKey, profile !== null, run]);

  // Streets: load the tiles on screen whenever the map stops moving, then rebuild once per batch.
  const tiles = useRef(new Set<string>());
  // The tiles under a saved line, loaded with the first view whatever the zoom: routing it again needs all of
  // its streets, not only those on screen.
  const lineTileKeys = useRef<string[]>(initial ? lineTiles(initial) : []);
  const [zoomedOut, setZoomedOut] = useState(false);
  useEffect(() => {
    if (!map || !profile) return;
    let busy = false;
    let again = false;
    let stopped = false;
    // Corridor tiles still to load in the background; `light` for the tiles of Full polygons, of which only the
    // main roads are wanted until the map shows them.
    let mainQueue: { key: string; light: boolean }[] | null = null;
    const lightDone = new Set<string>();
    const load = async () => {
      const e = engine.current;
      if (!e || stopped) return;
      if (busy) {
        again = true;
        return;
      }
      const tooFar = map.getZoom() < MIN_LOAD_ZOOM;
      setZoomedOut(tooFar);
      const line = lineTileKeys.current;
      lineTileKeys.current = [];
      const b = map.getBounds();
      const onScreen = tooFar
        ? []
        : tilesFor([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]).map(([x, y]) => `${x}/${y}`);
      // Then, a batch at a time, the light tiles of the corridors drawn at "Main roads and railways only" and the
      // main roads of the towns between them.
      if (mainQueue === null) {
        busy = true;
        const c = await fetchMain();
        mainQueue = [
          ...c.main.map((key) => ({ key, light: false })),
          ...c.full.map((key) => ({ key, light: true })),
        ];
        busy = false;
        if (stopped || engine.current !== e) return;
      }
      const near = [...new Set([...line, ...onScreen])].filter((k) => !tiles.current.has(k));
      const pending = (t: { key: string; light: boolean }) =>
        !tiles.current.has(t.key) && !near.includes(t.key) && !(t.light && lightDone.has(t.key));
      const corridor = mainQueue.filter(pending).slice(0, MAIN_BATCH);
      mainQueue = mainQueue.filter((t) => pending(t) && !corridor.includes(t));
      const want = [...near.map((key) => ({ key, light: false })), ...corridor];
      if (mainQueue.length) again = true;
      if (!want.length) {
        if (again) {
          again = false;
          void load();
        }
        return;
      }
      busy = true;
      const done = (t: { key: string; light: boolean }) => (t.light ? lightDone : tiles.current);
      want.forEach((t) => done(t).add(t.key));
      // The count of areas loaded so far, so a slow load shows it is moving rather than stuck.
      let arrived = 0;
      const progress = () => setStatus(`${tNow("street.loading")} ${arrived}/${want.length}`);
      progress();
      setStatusFailed(false);
      const got = await Promise.allSettled(
        want.map((t) => {
          const [x, y] = t.key.split("/").map(Number);
          const p = t.light ? fetchTile(x!, y!, true) : fetchTile(x!, y!);
          return p.finally(() => {
            arrived++;
            if (!stopped) progress();
          });
        }),
      );
      busy = false;
      if (stopped || engine.current !== e) {
        want.forEach((t) => done(t).delete(t.key));
        return;
      }
      let added = 0;
      let failed = 0;
      let reason: string | null = null;
      got.forEach((r, i) => {
        try {
          if (r.status === "rejected") throw r.reason;
          e.addOsm(r.value);
          added++;
        } catch (err) {
          done(want[i]!).delete(want[i]!.key);
          failed++;
          reason ??= err instanceof Error ? err.message : null;
        }
      });
      if (added) run((eng) => keepRoutedLegs(eng.rebuild(), initial?.view), false);
      setReady(e.ready());
      setLineLoaded(allLineTiles.current.every((k) => tiles.current.has(k)));
      setStatus(failed ? `${reason ?? tNow("rail.streetsFailed")} ${tNow("rail.moveMap")}` : null);
      setStatusFailed(failed > 0);
      if (again) {
        again = false;
        void load();
      }
    };
    const onMove = () => void load();
    map.on("moveend", onMove);
    void load();
    return () => {
      stopped = true;
      map.off("moveend", onMove);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the tiles load per map and once the profile exists; `initial` is the line the editor opened with
  }, [map, profile !== null, fetchTile, fetchMain, run]);

  // Level crossings: from the railway tool's drawing, with the service its topology assumes.
  useEffect(() => {
    if (!profile) return;
    applied.current.crossings = crossingsKey;
    run((e) => e.setLevelCrossings(topologyText, ""), false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the profile first exists, not on each change of it
  }, [profile !== null, topologyText, crossingsKey, run]);

  // The project's street rules, again whenever they change in the project preferences.
  useEffect(() => {
    if (!profile || !rules) return;
    const r = { ...rules, ...(JSON.parse(projectRulesKey) as ProjectRules) };
    if (JSON.stringify(r) === JSON.stringify(rules)) return;
    setRules(r);
    run((e) => e.setSettings(profile, r), false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the project's rules change; the effect itself sets `rules`
  }, [projectRulesKey, profile !== null, rules !== null, run]);

  return zoomedOut;
}
