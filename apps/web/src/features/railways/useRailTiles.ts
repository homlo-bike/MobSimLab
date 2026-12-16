import type { Map as MapLibreMap } from "maplibre-gl";
import { type MutableRefObject, useCallback, useEffect, useRef, useState } from "react";
import { tNow } from "../../i18n/i18n";
import { MAX_TILES_PER_VIEW, MIN_LOAD_ZOOM, tilesFor } from "../street-lines/tiles";
import type { DelayShares, TileFetcher } from "../street-lines/types";
import type { StreetSetup } from "../street-setup/types";
import type { LoadedTiles, RailEditorEngine } from "./editorEngine";
import { drawRailOverview } from "./mapLayers";
import type { FeatureCollection, SwitchChoice } from "./types";

/** The overview of existing railways answers boxes up to this many degrees a side (the API's limit). */
const OVERVIEW_SPAN_DEG = 12;

/**
 * Purpose: feed the railway engine what it builds on besides the drawing: streets for level crossings,
 * existing railways for joins, the GIS tab's street setups, and the project's delays and design rules.
 * Output: `streets`, a counter that changes whenever the engine got something new (so the view rebuilds),
 * its setter for other sources, and a note on why streets or railways are missing.
 * Side effects: loads tiles when the map stops moving.
 */
export function useRailTiles({
  map,
  ready,
  engine,
  fetchTile,
  fetchRails,
  fetchOverview,
  existingRailways,
  streetSetups,
  delays,
  designValues,
  designTexts = null,
  switchChoice,
  tiles,
}: {
  map: MapLibreMap | null;
  ready: boolean;
  engine: MutableRefObject<RailEditorEngine | null>;
  fetchTile: TileFetcher;
  fetchRails: TileFetcher;
  /** The existing railways of a box from the project's import, drawn while zoomed out past the tiles. */
  fetchOverview?: (b: [number, number, number, number]) => Promise<FeatureCollection>;
  existingRailways: boolean;
  streetSetups: readonly StreetSetup[];
  delays: DelayShares | null;
  designValues: Readonly<Record<string, number>> | null;
  /** The project's text design values (electrification, colour…), as `<mode>.<field>` or `<field>`. */
  designTexts?: Readonly<Record<string, string>> | null;
  switchChoice: SwitchChoice | null;
  /** The tiles in the engine: kept with it, so an engine taken over from an editor just closed loads none again. */
  tiles: MutableRefObject<LoadedTiles>;
}) {
  // Streets for level crossings and existing railways for joins: the tiles on screen, loaded when
  // the map stops moving, the same tiles the street line tool routes on. Each batch of new tiles
  // triggers one rebuild.
  const [streets, setStreets] = useState(0);
  const [streetNote, setStreetNote] = useState<string | null>(null);
  // The tiles under the drawing (`loadUnder`), and the loader of the map shown now.
  const under = useRef<string[]>([]);
  const reload = useRef<(() => void) | null>(null);
  const loadUnder = useCallback((keys: string[]) => {
    if (keys.every((k) => under.current.includes(k))) return;
    under.current = keys;
    reload.current?.();
  }, []);
  // Street setups from the GIS tab override OSM for street running; a change rebuilds.
  const setupsJson = JSON.stringify(streetSetups);
  useEffect(() => {
    const e = engine.current;
    if (!ready || !e) return;
    e.setStreetSetups(JSON.parse(setupsJson) as StreetSetup[]);
    setStreets((n) => n + 1);
  }, [engine, ready, setupsJson]);
  // The project's delays in traffic (a tram's running time in streets) and design rules per mode; a change rebuilds.
  const delaysJson = delays ? JSON.stringify(delays) : "";
  const rules = { ...designTexts, ...designValues };
  const rulesJson = Object.keys(rules).length ? JSON.stringify(rules) : "";
  const valuesSet = useRef(false);
  useEffect(() => {
    const e = engine.current;
    // Nothing to set, and nothing set before to clear.
    if (!ready || !e || (!delaysJson && !rulesJson && !valuesSet.current)) return;
    valuesSet.current = true;
    const d = delaysJson ? (JSON.parse(delaysJson) as DelayShares) : null;
    e.setValues({
      ...(d
        ? { street_mixed_traffic_delay_share: d.mixed_traffic, street_bus_lane_delay_share: d.bus_lane }
        : {}),
      ...(rulesJson ? (JSON.parse(rulesJson) as Record<string, number | string>) : {}),
    });
    setStreets((n) => n + 1);
  }, [engine, ready, delaysJson, rulesJson]);
  // The switches the project uses and its default turnouts; a change rebuilds.
  const switchJson = switchChoice ? JSON.stringify(switchChoice) : "";
  const switchSet = useRef(false);
  useEffect(() => {
    const e = engine.current;
    if (!ready || !e || (!switchJson && !switchSet.current)) return;
    switchSet.current = true;
    e.setSwitchChoice(
      switchJson ? (JSON.parse(switchJson) as SwitchChoice) : { off: [], default_turnout: {} },
    );
    setStreets((n) => n + 1);
  }, [engine, ready, switchJson]);
  useEffect(() => {
    if (!map || !ready) return;
    // The tiles in the engine, loaded again once existing railways are turned on or off.
    const loaded = tiles.current;
    // Turning existing railways off forgets them; turning them on reloads the tiles on screen.
    if (!existingRailways && loaded.rails !== false) {
      engine.current?.clearRails();
      drawRailOverview(map, { type: "FeatureCollection", features: [] });
      setStreets((n) => n + 1);
    }
    if (loaded.rails !== existingRailways) {
      loaded.keys.clear();
      loaded.rails = existingRailways;
    }
    const keys = loaded.keys;
    let busy = false;
    let again = false;
    let stopped = false;
    // The overview of existing railways: the box fetched last, a view inside it needs nothing new.
    let overviewBox: [number, number, number, number] | null = null;
    const overview = () => {
      if (!existingRailways || !fetchOverview || map.getZoom() >= MIN_LOAD_ZOOM) return;
      const b = map.getBounds();
      const [w, s, e, n] = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
      const o = overviewBox;
      if (o && w >= o[0] && s >= o[1] && e <= o[2] && n <= o[3]) return;
      // Half a view more on each side, so a short pan needs nothing new; within the API's limit.
      const half = (lo: number, hi: number, min: number, max: number): [number, number] => {
        const c = (lo + hi) / 2;
        const r = Math.min(hi - lo, OVERVIEW_SPAN_DEG / 2 - 0.01);
        return [Math.max(min, c - r), Math.min(max, c + r)];
      };
      const [x0, x1] = half(w, e, -180, 180);
      const [y0, y1] = half(s, n, -85, 85);
      const box: [number, number, number, number] = [x0, y0, x1, y1];
      fetchOverview(box).then(
        (lines) => {
          if (stopped) return;
          overviewBox = box;
          drawRailOverview(map, lines);
        },
        () => undefined,
      );
    };
    const load = async () => {
      overview();
      const e = engine.current;
      if (!e || stopped) return;
      if (busy) {
        again = true;
        return;
      }
      // The tiles under the drawing load whatever the map shows, a batch at a time, so the checks against
      // existing railways and streets cover the whole drawing (Syria B082); then the tiles on screen.
      const drawing = under.current.filter((k) => !keys.has(k));
      const zoomedOut = map.getZoom() < MIN_LOAD_ZOOM;
      const b = map.getBounds();
      const onScreen = zoomedOut
        ? []
        : tilesFor([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]).map(([x, y]) => `${x}/${y}`);
      const want = [...new Set([...drawing.slice(0, MAX_TILES_PER_VIEW), ...onScreen])].filter(
        (k) => !keys.has(k),
      );
      const zoomNote = !zoomedOut
        ? null
        : existingRailways
          ? tNow("rail.zoomInRails", { zoom: MIN_LOAD_ZOOM })
          : tNow("rail.zoomInStreets", { zoom: MIN_LOAD_ZOOM });
      if (zoomNote) setStreetNote(zoomNote);
      if (!want.length) return;
      // More of the drawing's tiles wait for the next batch.
      if (drawing.length > MAX_TILES_PER_VIEW) again = true;
      busy = true;
      want.forEach((k) => keys.add(k));
      const fetchAll = (f: TileFetcher) =>
        Promise.allSettled(
          want.map((k) => {
            const [x, y] = k.split("/").map(Number);
            return f(x!, y!);
          }),
        );
      const [got, rails] = await Promise.all([
        fetchAll(fetchTile),
        existingRailways ? fetchAll(fetchRails) : Promise.resolve([]),
      ]);
      if (stopped || engine.current !== e) {
        busy = false;
        want.forEach((k) => keys.delete(k));
        return;
      }
      // The engine reads each tile and says which it could not read.
      const add = (rs: PromiseSettledResult<string>[], into: (xml: string) => Promise<void>) =>
        Promise.allSettled(
          rs.map((r) => (r.status === "rejected" ? Promise.reject(r.reason) : into(r.value))),
        );
      const [streetsIn, railsIn] = await Promise.all([
        add(got, (xml) => e.addStreetTile(xml)),
        add(rails, (xml) => e.addRailTile(xml)),
      ]);
      busy = false;
      // The tiles are in the engine now, also when this editor closed meanwhile (the next one takes the engine).
      if (stopped || engine.current !== e) return;
      let added = 0;
      let reason: string | null = null;
      let railReason: string | null = null;
      streetsIn.forEach((r, i) => {
        if (r.status === "fulfilled") return added++;
        keys.delete(want[i]!);
        reason ??= r.reason instanceof Error ? r.reason.message : tNow("rail.streetsFailed");
      });
      railsIn.forEach((r, i) => {
        if (r.status === "fulfilled") return added++;
        keys.delete(want[i]!);
        railReason ??= r.reason instanceof Error ? r.reason.message : tNow("rail.railsFailed");
      });
      if (added) setStreets((n) => n + 1);
      const notes = [
        reason && `${reason} ${tNow("rail.crossingsWhereLoaded")}`,
        railReason && `${railReason} ${tNow("rail.joinsWhereLoaded")}`,
      ].filter(Boolean);
      setStreetNote(notes.length ? `${notes.join(" ")} ${tNow("rail.moveMap")}` : zoomNote);
      if (again) {
        again = false;
        void load();
      }
    };
    const onMove = () => void load();
    map.on("moveend", onMove);
    reload.current = onMove;
    void load();
    return () => {
      stopped = true;
      reload.current = null;
      map.off("moveend", onMove);
    };
  }, [engine, map, ready, fetchTile, fetchRails, fetchOverview, existingRailways, tiles]);
  return { streets, setStreets, streetNote, loadUnder };
}
