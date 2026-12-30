import type { Map as MapLibreMap } from "maplibre-gl";
import { useCallback, useEffect, useRef, useState } from "react";
import { engineErrorText } from "../../i18n/engine";
import { tNow } from "../../i18n/i18n";
import { getLogger } from "../../logging/logger";
import { fetchStreetTile, loadStreetInfos } from "../street-lines/engine";
import { tilesFor } from "../street-lines/tiles";
import type { TileFetcher } from "../street-lines/types";
import {
  LANE_MIN_ZOOM,
  loadLaneEngine,
  type LaneEngine,
  type LaneEngineLoader,
  type LaneGeometry,
  type TrafficSide,
} from "../street-setup/lanes";
import type { JunctionSetup, StreetInfo, StreetInfoLoader, StreetSetup } from "../street-setup/types";
import { shared, sharedTile } from "./cache";
import { fetchStreetOverview, type OverviewFetcher, overviewCells } from "./overview";
import {
  drawStreetJunctions,
  drawStreetLanes,
  drawStreetLines,
  ensureStreetLayout,
  removeStreetLayout,
  sinkStreetLayout,
  STREET_MIN_ZOOM,
} from "./layers";

const log = getLogger("street-layout");

export interface StreetLayoutOptions {
  /** The project's street setups (GIS tab), applied to the lanes. */
  setups: readonly StreetSetup[];
  /** The project's junction setups: traffic lights given to or taken from junctions. */
  junctions?: readonly JunctionSetup[];
  /** The side traffic drives on (Project preferences, `street.driving_side`). */
  trafficSide?: TrafficSide;
  /** Street tile loader (OSM XML); tests inject a fake. */
  fetchTile?: TileFetcher;
  /** Street parser loader; tests inject a fake. */
  loadInfos?: StreetInfoLoader;
  /** Lane engine loader (osm2streets, ADR-0047); tests inject a fake. */
  loadLanes?: LaneEngineLoader;
  /** Streets of a box at once from the project's import (zoom 13 to 16); tests inject a fake. */
  fetchOverview?: OverviewFetcher;
  /** Whether a layer must stay above the street layout; by default the drawn network's and tools' layers. */
  isAbove?: (layerId: string) => boolean;
  /** Draw the street lines in one grey, not by transit priority (map tabs without its legend, O23). */
  plain?: boolean;
}

export interface StreetLayout {
  /** The streets loaded so far, by OSM way. */
  infos: ReadonlyMap<number, StreetInfo>;
  /** The lanes drawn last and the setups they were built with (null before the first build, or below zoom 16). */
  drawn: { g: LaneGeometry | null; setups: readonly StreetSetup[] } | null;
  /** What the streets are doing now (loading, zoom in to see them…), or null. */
  note: string | null;
  /** Why the streets cannot be loaded, or null. */
  error: string | null;
  /** Why the lanes cannot be drawn (the street lines stay), or null. */
  laneError: string | null;
}

const NO_JUNCTIONS: readonly JunctionSetup[] = [];
/** The layers kept above the street layout: everything but the basemap's and its own. */
const notStreetLayout = (id: string) =>
  /^(om-|pin-|hl-|ss-|sl-|rd-|jp-|ag-|noise-|pa-|spans-|water-)/.test(id);

/**
 * Purpose: load the streets on screen and draw them as the street layout (features/street-layout/layers): street
 * lines from zoom 13, lanes and junctions from zoom 16, with the setups applied. The same on every map tab; the GIS
 * tab's street setup tool reads what it returns to select and set up streets.
 * Side effects: adds the `st-` sources and layers while mounted; fetches street tiles from zoom 13; runs the lane
 * engine in a Web Worker.
 */
export function useStreetLayout(
  map: MapLibreMap | null,
  {
    setups,
    junctions = NO_JUNCTIONS,
    trafficSide = "right",
    fetchTile = fetchStreetTile,
    loadInfos = loadStreetInfos,
    loadLanes = loadLaneEngine,
    fetchOverview = fetchStreetOverview,
    isAbove = notStreetLayout,
    plain = false,
  }: StreetLayoutOptions,
): StreetLayout {
  const [parse, setParse] = useState<((xml: string) => StreetInfo[]) | null>(null);
  const [infos, setInfos] = useState<Map<number, StreetInfo>>(new Map());
  const [note, setNote] = useState<string | null>(() => tNow("street.loading"));
  const [error, setError] = useState<string | null>(null);
  const [laneError, setLaneError] = useState<string | null>(null);
  const [drawn, setDrawn] = useState<StreetLayout["drawn"]>(null);
  const isAboveRef = useRef(isAbove);
  isAboveRef.current = isAbove;
  const plainRef = useRef(plain);
  plainRef.current = plain;

  useEffect(() => {
    let alive = true;
    loadInfos()
      .then((p) => alive && setParse(() => p))
      .catch(
        (err: unknown) => alive && setError(tNow("setup.engineFailed", { error: engineErrorText(err) })),
      );
    return () => {
      alive = false;
    };
  }, [loadInfos]);

  // The lane engine. Tiles that arrive before it has started are handed over when it does.
  const xmls = useRef(new Map<string, string>());
  const laneRef = useRef<LaneEngine | null>(null);
  const [lanes, setLanes] = useState<LaneEngine | null>(null);
  const [tileCount, setTileCount] = useState(0);
  useEffect(() => {
    let alive = true;
    let engine: LaneEngine | null = null;
    loadLanes()
      .then((e) => {
        if (!alive) return e?.dispose();
        if (!e) return log.warn("the browser cannot run the lane engine (no Web Workers)");
        engine = e;
        for (const [k, xml] of xmls.current) e.addTile(k, xml);
        laneRef.current = e;
        setLanes(e);
      })
      .catch(
        (err: unknown) => alive && setLaneError(tNow("setup.lanesFailed", { error: engineErrorText(err) })),
      );
    return () => {
      alive = false;
      laneRef.current = null;
      engine?.dispose();
    };
  }, [loadLanes]);

  useEffect(() => {
    if (!map) return;
    ensureStreetLayout(map, plainRef.current);
    // Under the drawn network and the tools; from then on the layer list keeps its rows in order (map/applyStack).
    sinkStreetLayout(map, isAboveRef.current);
    return () => removeStreetLayout(map);
  }, [map]);
  useEffect(() => {
    if (map) ensureStreetLayout(map, plain);
  }, [map, plain]);

  // Streets on screen, loaded when the map stops moving: from zoom 13 to 16 the street lines of the view from the
  // project's import, one 0.05° square at a time (a quick database read each), else and from zoom 16 tile by tile
  // (the lanes need the tiles). Both are kept for every map tab (./cache).
  const tiles = useRef(new Set<string>());
  // The overview grid squares read so far (./overview `overviewCells`).
  const cells = useRef(new Set<string>());
  // Whether the overview answered "not held by the import" (or failed): the tiles are read from then on.
  const noOverview = useRef(false);
  useEffect(() => {
    if (!map || !parse) return;
    let busy = false;
    let again = false;
    let stopped = false;
    const merge = (found: StreetInfo[]) => {
      if (found.length)
        setInfos((old) => {
          const next = new Map(old);
          // A way cut at a tile edge: keep the longer shape.
          for (const s of found) {
            const prev = next.get(s.way);
            if (!prev || prev.coords.length < s.coords.length) next.set(s.way, s);
          }
          return next;
        });
    };
    /**
     * Loads the street lines of the view from the overview, square by square (nearest to the centre first, each drawn
     * as it arrives); false when the tiles must be read instead.
     */
    const overview = async (): Promise<boolean> => {
      if (noOverview.current || map.getZoom() >= LANE_MIN_ZOOM) return false;
      const b = map.getBounds();
      const todo = overviewCells([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]).filter(
        (c) => !cells.current.has(c.join(",")),
      );
      if (!todo.length) {
        setNote(null);
        return true;
      }
      setNote(tNow("street.loading"));
      let missing = false;
      await Promise.all(
        todo.map(async (box) => {
          const key = box.join(",");
          try {
            const xml = await shared(fetchOverview, `overview/${key}`, () => fetchOverview(box));
            if (stopped) return;
            if (xml === null) {
              missing = true;
              return;
            }
            merge(parse(xml));
            cells.current.add(key);
          } catch (err) {
            log.info(
              { error: engineErrorText(err) },
              "the street overview did not load: reading the street tiles",
            );
            missing = true;
          }
        }),
      );
      if (stopped) return true;
      if (missing) {
        noOverview.current = true;
        return false;
      }
      setNote(null);
      return true;
    };
    const load = async () => {
      if (stopped) return;
      if (busy) {
        again = true;
        return;
      }
      if (map.getZoom() < STREET_MIN_ZOOM) {
        setNote(tNow("setup.zoomIn", { zoom: STREET_MIN_ZOOM }));
        return;
      }
      busy = true;
      const done = await overview();
      if (stopped) return;
      if (done) {
        busy = false;
        if (again) {
          again = false;
          void load();
        }
        return;
      }
      // The view may have been zoomed out while the overview was asked for.
      if (map.getZoom() < STREET_MIN_ZOOM) {
        busy = false;
        setNote(tNow("setup.zoomIn", { zoom: STREET_MIN_ZOOM }));
        return;
      }
      const b = map.getBounds();
      const want = tilesFor([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()])
        .map(([x, y]) => `${x}/${y}`)
        .filter((k) => !tiles.current.has(k));
      if (!want.length) {
        busy = false;
        setNote(null);
        return;
      }
      want.forEach((k) => tiles.current.add(k));
      setNote(tNow("street.loading"));
      const got = await Promise.allSettled(
        want.map((k) => {
          const [x, y] = k.split("/").map(Number);
          return sharedTile(fetchTile, x!, y!);
        }),
      );
      busy = false;
      if (stopped) return;
      const found: StreetInfo[] = [];
      let reason: string | null = null;
      got.forEach((r, i) => {
        try {
          if (r.status === "rejected") throw r.reason;
          found.push(...parse(r.value));
          xmls.current.set(want[i]!, r.value);
          laneRef.current?.addTile(want[i]!, r.value);
        } catch (err) {
          tiles.current.delete(want[i]!);
          reason ??= err instanceof Error ? err.message : tNow("setup.someFailed");
        }
      });
      setTileCount(xmls.current.size);
      merge(found);
      setNote(reason ? tNow("setup.tryAgain", { reason }) : null);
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
  }, [map, parse, fetchTile, fetchOverview]);

  useEffect(() => {
    if (map) drawStreetLines(map, infos.values(), setups);
  }, [map, infos, setups]);

  // Lanes of the loaded tiles on screen, rebuilt shortly after the map stops or a setup changes.
  const built = useRef<{ keys: string; setups: readonly StreetSetup[]; side: TrafficSide } | null>(null);
  const junctionsRef = useRef(junctions);
  junctionsRef.current = junctions;
  // A two-way stop's main road without one set: the biggest streets there, by their OSM class.
  const infosRef = useRef(infos);
  infosRef.current = infos;
  const classOf = useCallback((way: number) => infosRef.current.get(way)?.class, []);
  useEffect(() => {
    if (!map || !lanes) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let seq = 0;
    const run = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        if (stopped || map.getZoom() < LANE_MIN_ZOOM) return;
        const b = map.getBounds();
        const keys = tilesFor([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()])
          .map(([x, y]) => `${x}/${y}`)
          .filter((k) => xmls.current.has(k));
        const sig = keys.join(",");
        const same =
          built.current?.keys === sig &&
          built.current.setups === setups &&
          built.current.side === trafficSide;
        if (!keys.length || same) return;
        const mine = ++seq;
        try {
          const g = await lanes.build(keys, setups, trafficSide);
          if (stopped || mine !== seq) return;
          built.current = { keys: sig, setups, side: trafficSide };
          drawStreetLanes(map, g, junctionsRef.current, classOf);
          setDrawn({ g, setups });
          setLaneError(null);
        } catch (err) {
          if (stopped || mine !== seq) return;
          built.current = null;
          drawStreetLanes(map, null);
          setDrawn(null);
          setLaneError(tNow("setup.lanesFailed", { error: engineErrorText(err) }));
        }
      }, 250);
    };
    map.on("moveend", run);
    run();
    return () => {
      stopped = true;
      clearTimeout(timer);
      map.off("moveend", run);
    };
  }, [map, lanes, setups, tileCount, trafficSide, classOf]);

  // Traffic lights the planner sets show at once, without building the lanes again.
  useEffect(() => {
    if (map) drawStreetJunctions(map, drawn?.g ?? null, junctions, classOf);
  }, [map, drawn, junctions, classOf, infos]);

  return { infos, drawn, note, error, laneError };
}
