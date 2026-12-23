import type { Map as MapLibreMap } from "maplibre-gl";
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from "react";
import { engineErrorText } from "../../i18n/engine";
import { tNow, useI18n } from "../../i18n/i18n";
import { useConsoleNotice } from "../../shell/messageConsole";
import { drawingTiles } from "./drawingTiles";
import {
  editorEngineInPage,
  keepEngine,
  type LoadedTiles,
  loadEditorEngine,
  type RailEditorEngine,
  takeKeptEngine,
} from "./editorEngine";
import { fitBox } from "./railMapMoves";
import { withChecksOf } from "./railEditorDefaults";
import type { LonLat, Network, RailEngineLoader, RailView, Track } from "./types";
import { useTerrainHeights } from "./useTerrainHeights";

/** How long the edits must pause before the whole network's checks are built, ms. */
const CHECKS_PAUSE_MS = 350;

/** Purpose: load the rail engine, or take over the one of the editor just closed on this project. */
export function useRailEngine({
  loadEngine,
  optsKey,
  setError,
}: {
  loadEngine: RailEngineLoader | undefined;
  optsKey: string | undefined;
  setError: Dispatch<SetStateAction<string | null>>;
}) {
  const engine = useRef<RailEditorEngine | null>(null);
  const [ready, setReady] = useState(false);
  // The tiles in the engine (`useRailTiles`), kept with it.
  const loadedTiles = useRef<LoadedTiles>({ keys: new Set(), rails: null });
  useEffect(() => {
    let alive = true;
    // The engine of the editor just closed on this project (a scenario chosen, undo, redo) is taken over with
    // what it loaded; a worker's only, as tests load their own.
    const keepKey = !loadEngine && optsKey && typeof Worker !== "undefined" ? optsKey : null;
    const kept = keepKey ? takeKeptEngine(keepKey) : null;
    if (kept) {
      engine.current = kept.engine;
      loadedTiles.current = kept.tiles;
      setReady(true);
    } else
      (loadEngine ? loadEngine().then(editorEngineInPage) : loadEditorEngine())
        .then((e) => {
          if (!alive) return e.dispose();
          engine.current = e;
          setReady(true);
        })
        .catch((err) => setError(tNow("rail.engineFailed", { error: engineErrorText(err) })));
    return () => {
      alive = false;
      const e = engine.current;
      engine.current = null;
      if (e && keepKey) keepEngine(keepKey, e, loadedTiles.current);
      else e?.dispose();
    };
  }, [loadEngine, optsKey, setError]);

  return { engine, ready, loadedTiles };
}

/**
 * Purpose: build the drawing in the engine (a quick build, then the checks after a pause), load the streets and
 * terrain under it, open the map on it, and share its topology.
 */
export function useRailBuild({
  map,
  engine,
  ready,
  shown,
  streets,
  released,
  holding,
  draft,
  setError,
  loadUnder,
  fetchHeights,
  setStreets,
  source,
  frame,
  initial,
  resumed,
  onTopologyChange,
  onFullBuild,
}: {
  map: MapLibreMap | null;
  engine: MutableRefObject<RailEditorEngine | null>;
  ready: boolean;
  shown: { doc: Network; draftId: number | null } | null;
  streets: number;
  released: number;
  holding: MutableRefObject<boolean>;
  draft: Track | null;
  setError: Dispatch<SetStateAction<string | null>>;
  loadUnder: (keys: string[]) => void;
  fetchHeights: (points: LonLat[]) => Promise<(number | null)[]>;
  setStreets: Dispatch<SetStateAction<number>>;
  source: string;
  frame: boolean;
  initial: Network | null;
  resumed: MutableRefObject<boolean>;
  onTopologyChange: ((topology: unknown) => void) | undefined;
  /** Called with each full build of the drawing (no track being drawn) and the drawing it was built from. */
  onFullBuild?: (doc: Network, view: RailView) => void;
}) {
  const { t } = useI18n();
  // The engine builds away from the page and answers later: the view is of the last build that came back,
  // which is the drawing as it was a moment ago while a newer build is under way.
  const [view, setView] = useState<RailView | null>(null);
  // Whether the last build asked for has not come back: the counts of errors and warnings are then of the
  // drawing before the last edit, and say so instead of a few seconds of wrong numbers (Syria test).
  const [checking, setChecking] = useState(false);
  const builds = useRef(0);
  // The last full build's view: a quick build shows its checks until the next full one.
  const fullView = useRef<RailView | null>(null);
  const fullBuilt = useRef(onFullBuild);
  fullBuilt.current = onFullBuild;
  useEffect(() => {
    const e = engine.current;
    if (!ready || !shown || !e) return;
    const n = ++builds.current;
    setChecking(true);
    const done = () => n === builds.current && setChecking(false);
    // While something is dragged or a track is drawn, the geometry only: the whole network's checks on every
    // step made dragging and drawing lag (Damascus, Hijaz). The full build follows when it ends.
    const quick = holding.current || shown.draftId !== null;
    const shownFull = (v: RailView) => {
      setError(null);
      setView(v.quick ? withChecksOf(v, fullView.current) : v);
      if (!v.quick) {
        fullView.current = v;
        if (shown.draftId === null) fullBuilt.current?.(shown.doc, v);
      }
    };
    // The pause before the full build, cleared when the quick build already brought the checks.
    const pause: { t?: ReturnType<typeof setTimeout> } = {};
    // Any other edit shows its geometry from a quick build first, and its checks when the full build behind it
    // comes back: the map took a second to follow each click on a large drawing (Hijaz, 17 Dec).
    if (!quick)
      e.build(shown.doc, shown.draftId, false, true).then(
        (v) => {
          if (engine.current !== e || !v || n !== builds.current) return;
          // An engine that builds in full anyway (in the page) answered with the checks: nothing to wait for.
          if (!v.quick) {
            clearTimeout(pause.t);
            done();
            shownFull(v);
            return;
          }
          setView(withChecksOf(v, fullView.current));
        },
        () => {},
      );
    // While drawing or dragging, only the part the pointer moves is built when it can be (partBuild.ts).
    const full = () =>
      e.build(shown.doc, shown.draftId, false, quick, quick).then(
        (v) => {
          done();
          // Null: a newer build was asked for before this one started.
          if (engine.current !== e || !v) return;
          shownFull(v);
        },
        (err: unknown) => {
          done();
          if (engine.current !== e) return;
          setError(engineErrorText(err));
          setView(null);
        },
      );
    if (quick) {
      void full();
      return;
    }
    // The checks once the edits pause: clicks in a row do not each wait for the whole network's checks.
    pause.t = setTimeout(() => void full(), CHECKS_PAUSE_MS);
    return () => clearTimeout(pause.t);
    // `streets` changes when new streets arrive; the engine holds them. `released`: a drag ended, so the
    // drawing is built in full.
  }, [ready, shown, streets, released, engine, holding, setError]);
  // The streets and existing railways under the whole drawing load, not only where the map has been (B082).
  useEffect(() => {
    if (view) loadUnder(drawingTiles(view));
  }, [view, loadUnder]);
  const lastView = useRef<RailView | null>(null);
  if (view) lastView.current = view;
  // The checks of the drawing as it stood before a track was started: while one is drawn, its
  // loose end and the turnout it leaves were counted as errors in the top bar for a few seconds,
  // and gone again when it was finished (Damascus test, B098).
  const drawnView = useRef<RailView | null>(null);
  if (view && !draft && !checking) drawnView.current = view;

  const { terrainError, retryTerrain, loadAllTerrain } = useTerrainHeights({
    engine,
    view,
    draft,
    fetchHeights,
    setStreets,
  });
  // Terrain that did not load, with its Retry button, as a console line.
  useConsoleNotice(
    "rail.terrain",
    "warning",
    source,
    terrainError ? t("rail.terrainFailed", { reason: terrainError }) : null,
    [{ label: t("save.retry"), run: retryTerrain }],
  );

  // A saved drawing opens with the map on it, unless the map is to stay where it is.
  const framed = useRef(!frame || initial === null || resumed.current);
  useEffect(() => {
    if (framed.current || !map || !view) return;
    framed.current = true;
    if (view.bbox) fitBox(map, view.bbox, { padding: 60, duration: 0, maxZoom: 17 });
  }, [map, view]);

  // Share the topology with the street line tool when the level crossings change (not while drawing).
  const topologyChanged = useRef(onTopologyChange);
  topologyChanged.current = onTopologyChange;
  const crossingsKey = view && shown?.draftId === null ? JSON.stringify(view.level_crossings) : null;
  useEffect(() => {
    const e = engine.current;
    if (crossingsKey === null || !e) return;
    let latest = true;
    void e.topology().then(
      (topology) => {
        if (latest && engine.current === e) topologyChanged.current?.(topology);
      },
      () => undefined,
    );
    return () => {
      latest = false;
    };
  }, [crossingsKey, engine]);

  return { view, checking, lastView, drawnView, loadAllTerrain };
}
