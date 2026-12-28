import { Marker, type Map as MapLibreMap, type MapMouseEvent } from "maplibre-gl";
import { type Dispatch, type SetStateAction, useEffect, useMemo, useRef, useState } from "react";
import { tNow } from "../../i18n/i18n";
import { MAP_CURSOR, useMapCursor } from "../../map/mapCursor";
import { useHeldWhileHidden } from "../../shell/usePageVisible";
import type { DemandZone } from "../../kits/ZoneEditor";
import { buildRailView } from "../railways/engine";
import type { Network, RailEngineLoader } from "../railways/types";
import type { LineView } from "../street-lines/types";
import { drawJourney, drawNetwork, drawZones, ensureLayers, removeLayers } from "./mapLayers";
import type { PluginLineInput, StreetLineInput } from "./network";
import { NO_RIDE_SOURCES, railLinkLines, ridePath, trackLayerLines, type RideSources } from "./rides";
import type { Journey, LonLat, Timetable } from "./types";
import { walkLegPath } from "./walks";

const EMPTY_TT: Timetable = { stops: [], routes: [], trips: [], transfers: [], frequency_patterns: [] };

/** Purpose: the A or B marker element (A filled, B outlined, as in design A). */
function pinElement(label: string): HTMLElement {
  const el = document.createElement("div");
  el.textContent = label;
  el.setAttribute("aria-label", tNow("jp.point", { label }));
  Object.assign(el.style, {
    width: "30px",
    height: "30px",
    boxSizing: "border-box",
    borderRadius: "50%",
    background: label === "A" ? "#0f172a" : "#ffffff",
    color: label === "A" ? "#ffffff" : "#0f172a",
    border: "2px solid #0f172a",
    font: "700 14px/26px system-ui, sans-serif",
    textAlign: "center",
    boxShadow: "0 1px 4px rgba(0,0,0,.35)",
    cursor: "grab",
  });
  return el;
}

interface MapInputs {
  map: MapLibreMap | null;
  timetable: Timetable | null;
  drawnRail: Timetable | null;
  railway: Network | null;
  loadRail: RailEngineLoader;
  streetLines: readonly StreetLineInput[];
  pluginLines: readonly PluginLineInput[];
  demandZones: readonly DemandZone[];
  skipped: ReadonlySet<string>;
  journey: Journey | null;
  walkPaths: ReadonlyMap<string, LonLat[]> | undefined;
  parkPaths: ReadonlyMap<string, LonLat[]> | undefined;
  a: LonLat | null;
  b: LonLat | null;
  setA: (p: LonLat) => void;
  setB: (p: LonLat) => void;
  picking: "a" | "b" | null;
  setPicking: Dispatch<SetStateAction<"a" | "b" | null>>;
}

/**
 * Purpose: the journey planner's map: its layers, the network and journey drawn along tracks and streets,
 * the service zones, picking A and B by clicking, and the draggable A and B markers.
 * Side effects: adds layers, two markers and a click handler to the map while mounted.
 */
export function useJourneyMap({
  map,
  timetable,
  drawnRail,
  railway,
  loadRail,
  streetLines,
  pluginLines,
  demandZones,
  skipped,
  journey,
  walkPaths,
  parkPaths,
  a,
  b,
  setA,
  setB,
  picking,
  setPicking,
}: MapInputs) {
  // Map layers, network and journey drawing.
  useEffect(() => {
    if (!map) return;
    ensureLayers(map);
    return () => removeLayers(map);
  }, [map]);
  // Lines and rides are drawn along their street line, the railway's tracks or the ferry's legs, walks along
  // the streets.
  const [tracks, setTracks] = useState<LonLat[][]>([]);
  const railKey = drawnRail && railway?.tracks?.length ? JSON.stringify(railway) : "";
  // Not built again for each save made in another tab while this page is in the background: once, when shown.
  const shownKey = useHeldWhileHidden(railKey);
  useEffect(() => {
    if (!shownKey) {
      setTracks([]);
      return;
    }
    let live = true;
    void buildRailView(JSON.parse(shownKey) as Network, loadRail)
      .then((view) => {
        if (live) setTracks(railLinkLines(trackLayerLines(view), view.stations));
      })
      .catch(() => live && setTracks([]));
    return () => {
      live = false;
    };
  }, [shownKey, loadRail]);
  const rideSources: RideSources = useMemo(() => {
    const lines = new Map<string, LineView>();
    streetLines.forEach((l, i) => lines.set(`s${i}:street-${l.name}`, l.view));
    const plugin = new Map(pluginLines.filter((l) => l.legPaths).map((l) => [`plugin:${l.id}`, l]));
    return lines.size || tracks.length || plugin.size ? { street: lines, tracks, plugin } : NO_RIDE_SOURCES;
  }, [streetLines, tracks, pluginLines]);
  useEffect(() => {
    if (map) drawNetwork(map, timetable ?? EMPTY_TT, rideSources);
  }, [map, timetable, rideSources]);
  useEffect(() => {
    if (map)
      drawJourney(map, journey, {
        walk: (l) => walkLegPath(l, walkPaths),
        ride: (l) => ridePath(l, rideSources),
        park: (l) => (l.to.stop_id ? parkPaths?.get(l.to.stop_id) : null),
      });
  }, [map, journey, walkPaths, parkPaths, rideSources]);
  const shownZones = useMemo(
    () => demandZones.filter((z) => !skipped.has(`zone:${z.id}`)),
    [demandZones, skipped],
  );
  useEffect(() => {
    if (map) drawZones(map, shownZones);
  }, [map, shownZones]);
  // Picking A and B by clicking the map. Once both are chosen they stay until the planner clears them.
  const done = !!a && !!b;
  const pickRef = useRef(picking);
  pickRef.current = done ? null : picking;
  useEffect(() => {
    if (!map) return;
    const onClick = (e: MapMouseEvent) => {
      const which = pickRef.current;
      if (!which) return;
      const p: LonLat = [e.lngLat.lng, e.lngLat.lat];
      if (which === "a") {
        setA(p);
        setPicking((cur) => (cur === "a" && !b ? "b" : null));
      } else {
        setB(p);
        setPicking(null);
      }
    };
    map.on("click", onClick);
    return () => {
      map.off("click", onClick);
    };
  }, [map, b, setA, setB, setPicking]);
  useMapCursor(map, "pick", picking && !done ? MAP_CURSOR.pin : null);

  // Draggable A and B markers.
  const markers = useRef<{ a?: Marker; b?: Marker }>({});
  useEffect(() => {
    if (!map) return;
    for (const [key, pos, set] of [
      ["a", a, setA],
      ["b", b, setB],
    ] as const) {
      const m = markers.current[key];
      if (!pos) {
        m?.remove();
        delete markers.current[key];
        continue;
      }
      if (m) {
        m.setLngLat(pos);
        m.setDraggable(!(a && b));
        continue;
      }
      const nm = new Marker({ element: pinElement(key.toUpperCase()), draggable: !(a && b) })
        .setLngLat(pos)
        .addTo(map);
      nm.on("dragend", () => {
        const ll = nm.getLngLat();
        set([ll.lng, ll.lat]);
      });
      markers.current[key] = nm;
    }
  }, [map, a, b, setA, setB]);
  useEffect(
    () => () => {
      markers.current.a?.remove();
      markers.current.b?.remove();
      markers.current = {};
    },
    [],
  );

  return { shownZones, done };
}
