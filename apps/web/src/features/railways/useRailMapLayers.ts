/**
 * Everything the railway editor draws on the map: its layers and level colours, the drawing with the selection, the
 * storage labels, what a track needs room for, the connection points, the service lines with their stops, and the
 * station marks. Also the selection shared with others, double-click zoom and the map pointer.
 */
import type { Map as MapLibreMap } from "maplibre-gl";
import { type MutableRefObject, useEffect, useMemo, useRef } from "react";
import { fitShape, type Shape, useShareSelection } from "../../collab/live";
import { useI18n } from "../../i18n/i18n";
import { useMapCursor } from "../../map/mapCursor";
import { DEFAULT_LEVEL_COLORS } from "../../workspace/preferences";
import { kindOf } from "./doc";
import type { RailEditorEngine } from "./editorEngine";
import { type Dragging, type Selection, sigs } from "./editorState";
import { drawServiceLines, removeServiceLines, serviceLinePaths, serviceLineStops } from "./linePaths";
import {
  drawNeeds,
  drawRail,
  drawStationMarks,
  drawStorageLabels,
  ensureRailLayers,
  NEEDS_LAYER,
  removeRailLayers,
  setLevelColors,
  showConnections,
  STATION_MARKS,
  zoomNeedsRedraw,
} from "./mapLayers";
import type { RailTool } from "./RailPanel";
import { RAIL_TOOL_CURSOR } from "./railCursor";
import { shapeZooms, stationMarks } from "./stationMarks";
import { storageLabels } from "./storage";
import { straightNeeds } from "./straightNeeds";
import type { Published } from "./useRailPublish";
import type { FeatureCollection, Level, LonLat, Network, RailView } from "./types";

interface Inputs {
  /** The map; null until it has loaded. */
  map: MapLibreMap | null;
  /** The editor's engine (its layer styles). */
  engine: MutableRefObject<RailEditorEngine | null>;
  /** The drawing, its last view and the selection. */
  doc: Network | null;
  view: RailView | null;
  sel: Selection | null;
  /** The drawing as shown, with the track being drawn ending at the pointer. */
  shown: { doc: Network; draftId: number | null } | null;
  /** The tool in hand, and what is being dragged. */
  tool: RailTool;
  dragging: MutableRefObject<Dragging>;
  /** The latitude the layers are scaled for. */
  lat: number;
  /** The colour of the tracks and stations on each level; the defaults when absent. */
  levelColors: Record<Level, string> | undefined;
  /** The last publication of the service lines, and whether it is of an older drawing. */
  published: Published | null;
  linesStale: boolean;
  /** Stops of the project's other modes: a station beside one is a hub. */
  otherStops: readonly LonLat[];
  /** Stations closer than this share a name, m. */
  stationGroupingM: number;
}

/**
 * Purpose: draw the railway editor's drawing on the map and keep it drawn as it changes. Inputs: see `Inputs`.
 * Side effects: adds layers to the map and removes them when the editor closes, sets the map's sources, shares the
 * selection with the others in the project, turns double-click zoom off while open and sets the map pointer.
 */
export function useRailMapLayers({
  map,
  engine,
  doc,
  view,
  sel,
  shown,
  tool,
  dragging,
  lat,
  levelColors,
  published,
  linesStale,
  otherStops,
  stationGroupingM,
}: Inputs): void {
  const { t } = useI18n();
  // Layers.
  useEffect(() => {
    if (!map) return;
    ensureRailLayers(map, lat);
    return () => removeRailLayers(map);
  }, [map, lat]);
  // The level colours, on the layers just made (the effect above runs first) and when the project changes them.
  useEffect(() => {
    if (map) setLevelColors(map, levelColors ?? DEFAULT_LEVEL_COLORS);
  }, [map, levelColors]);
  const selection: FeatureCollection = useMemo(() => {
    const features = [
      ...(view?.layers.tracks.features ?? []),
      ...(view?.layers.signals.features ?? []).filter((f) => f.geometry.type === "LineString"),
      ...(view?.layers.markers.features ?? []).filter((f) => f.properties.kind === "changeover"),
    ].filter((f) => sel && (f.properties.ref === sel.id || !!sel.more?.includes(f.properties.ref as number)));
    return { type: "FeatureCollection", features };
  }, [view, sel]);
  useEffect(() => {
    if (map && view && engine.current && map.getSource("rd-tracks"))
      drawRail(map, engine.current.layers, view, selection);
  }, [map, view, selection, engine]);
  // Rails, masts and wires are handed to the map only once it is zoomed in far enough to show them: zooming in
  // that far draws them.
  const drawnWith = useRef({ view, selection });
  drawnWith.current = { view, selection };
  useEffect(() => {
    if (!map) return;
    let before = map.getZoom();
    const onZoom = () => {
      const now = map.getZoom();
      const { view: v, selection: s } = drawnWith.current;
      if (zoomNeedsRedraw(before, now) && v && engine.current && map.getSource("rd-tracks"))
        drawRail(map, engine.current.layers, v, s);
      before = now;
    };
    map.on("zoomend", onZoom);
    return () => void map.off("zoomend", onZoom);
  }, [map, engine]);
  // The selected element is shown to the others in the project, outlined on their maps (10 §1.2 presence).
  const shared = useMemo(() => {
    if (!sel || !doc || !view) return null;
    const kind = kindOf(doc, sel.id, sigs(view));
    // Changeover points are not among the objects others see or comment on.
    if (!kind || kind === "changeover") return null;
    const ids = new Set([sel.id, ...(sel.more ?? [])]);
    const features = (["tracks", "platforms", "signals"] as const).flatMap((l) =>
      view.layers[l].features.filter((f) => ids.has(f.properties.ref as number)),
    );
    const shape = features.length ? fitShape({ type: "FeatureCollection", features } as Shape) : null;
    const object = { type: kind, id: String(sel.id) };
    return { selected: { object, shape }, key: `${kind}:${sel.id}:${JSON.stringify(shape)}` };
  }, [sel, doc, view]);
  useShareSelection(shared?.selected ?? null, shared?.key ?? "");
  useEffect(() => {
    if (!map || !view || !doc || !map.getSource("rd-tracks")) return;
    drawStorageLabels(
      map,
      storageLabels(doc, view, (role, n) =>
        t("rail.storageLabel", { role: t(role ? `rail.storageRole.${role}` : "rail.storage"), n }),
      ),
    );
  }, [map, view, doc, t]);
  // What the track drawn or selected needs room for, with the lengths: the straight out of a station or turnout,
  // the turnouts and the ramps (Homlo asked why turnouts and station exits need such long straights).
  useEffect(() => {
    if (!map || !view || !shown || !map.getSource(NEEDS_LAYER)) return;
    const ids =
      shown.draftId !== null
        ? [shown.draftId]
        : sel && kindOf(shown.doc, sel.id) === "track"
          ? [sel.id, ...(sel.more ?? [])]
          : [];
    drawNeeds(
      map,
      straightNeeds(shown.doc, view, ids, (kind, m) => t(`rail.need.${kind}`, { m })),
    );
  }, [map, view, shown, sel, t]);
  useEffect(() => {
    if (map) showConnections(map, tool === "track" || dragging.current?.kind === "end");
  }, [map, tool, view, dragging]);
  // The service lines on the map, like street lines: the tracks each line's trains use (from the last
  // publication, faded once the drawing changed) and its stops numbered in calling order.
  const linePaths = useMemo(
    () =>
      doc && view && published?.result
        ? serviceLinePaths(doc, view, published.result.section_trains ?? [], published.topology ?? null)
        : null,
    [doc, view, published],
  );
  const marks = useMemo(
    () =>
      view && doc
        ? stationMarks(
            view.stations,
            doc.lines ?? [],
            otherStops,
            stationGroupingM,
            sel?.id ?? null,
            doc.stations,
          )
        : null,
    [view, doc, otherStops, stationGroupingM, sel],
  );
  const lineStops = useMemo(
    () =>
      doc && view
        ? serviceLineStops(doc, view, shapeZooms(marks))
        : { type: "FeatureCollection" as const, features: [] },
    [doc, view, marks],
  );
  useEffect(() => {
    if (map && map.getSource("rd-tracks")) drawServiceLines(map, linePaths, lineStops, linesStale);
  }, [map, linePaths, lineStops, linesStale]);
  useEffect(() => {
    if (!map) return;
    return () => {
      if (map.getStyle?.()) removeServiceLines(map);
    };
  }, [map]);
  useEffect(() => {
    if (!map) return;
    map.doubleClickZoom.disable();
    return () => map.doubleClickZoom.enable();
  }, [map]);
  useMapCursor(map, "tool", RAIL_TOOL_CURSOR[tool]);

  // Stations as dots, symbols and markers with their names, by class (map/stopRules): names are map labels
  // that appear by zoom and never overlap.
  useEffect(() => {
    if (map && marks && map.getSource(STATION_MARKS)) drawStationMarks(map, marks);
  }, [map, marks]);
}
