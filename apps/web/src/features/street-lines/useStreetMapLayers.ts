import type { Map as MapLibreMap } from "maplibre-gl";
import { type RefObject, useEffect, useMemo } from "react";
import { sidedLegs } from "./geojson";
import {
  drawLine,
  drawOtherLines,
  drawRoads,
  drawStopNames,
  ensureLayers,
  removeLayers,
  setLineColor,
} from "./mapLayers";
import { MODES } from "./modes";
import { type SavedStreetLine, streetLineColor } from "./saved";
import { OPEN_LINE } from "./streetEditorDefaults";
import type { LineView, RoutingRules, StreetEngine, VehicleProfile } from "./types";

/**
 * Purpose: draw the street line editor's map layers: make them for as long as the editor, the map and the driving
 * side last, and draw the line's colour, the line and the project's other lines side by side where they share a
 * lane, the roads the vehicle may use, and the stop names.
 * Inputs: the map, the line and what the editor shows of it. Side effects: adds the layers to the map while mounted
 * and redraws them when what they show changes.
 */
export function useStreetMapLayers({
  map,
  rules,
  color,
  view,
  otherLines,
  showDepot,
  shownDepot,
  showRoads,
  engine,
  profile,
  ready,
  selected,
}: {
  map: MapLibreMap | null;
  rules: RoutingRules | null;
  color: string;
  view: LineView;
  otherLines: readonly SavedStreetLine[];
  showDepot: boolean;
  shownDepot: { out: number | undefined; in: number | undefined };
  showRoads: boolean;
  engine: RefObject<StreetEngine | null>;
  profile: VehicleProfile | null;
  ready: boolean;
  selected: number | null;
}): void {
  // Layers live as long as the editor, the map and the driving side.
  useEffect(() => {
    if (!map || !rules) return;
    ensureLayers(map, MODES.bus.color, rules.traffic_side);
    return () => removeLayers(map);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the driving side of the rules is read
  }, [map, rules?.traffic_side]);

  useEffect(() => {
    if (map && map.getSource("sl-legs")) setLineColor(map, color);
  }, [map, color, rules?.traffic_side]);

  // The line and the others, side by side where they share a lane.
  const sided = useMemo(
    () =>
      sidedLegs([
        { id: OPEN_LINE, view },
        ...otherLines.map((l, i) => ({ id: l.id ?? `other-${i}`, view: l.view })),
      ]),
    [view, otherLines],
  );

  useEffect(() => {
    if (map && map.getSource("sl-legs"))
      drawLine(map, view, showDepot ? shownDepot : null, sided.get(OPEN_LINE));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `shownDepot` is compared by its two stops
  }, [map, view, sided, showDepot, shownDepot.out, shownDepot.in, rules?.traffic_side]);

  useEffect(() => {
    if (map && map.getSource("sl-others"))
      drawOtherLines(
        map,
        otherLines.map((l, i) => ({
          view: l.view,
          color: streetLineColor(l),
          id: l.id,
          legs: sided.get(l.id ?? `other-${i}`),
        })),
      );
  }, [map, otherLines, sided, rules?.traffic_side]);

  useEffect(() => {
    if (map && map.getSource("sl-roads"))
      drawRoads(map, showRoads && engine.current ? engine.current.usableRoads() : null);
  }, [map, engine, profile, ready, showRoads, rules?.traffic_side]);

  // Stop names as map labels (map/stopRules): a stop group is named once, at its first stop.
  useEffect(() => {
    if (!map || !map.getSource("sl-stop-names")) return;
    const firstOfGroup = new Map<number, string>();
    for (const g of view.station_groups) if (g.stops[0] !== undefined) firstOfGroup.set(g.stops[0], g.name);
    const grouped = new Set(view.station_groups.flatMap((g) => g.stops));
    drawStopNames(
      map,
      view.points.flatMap((p) => {
        const name = p.kind === "via" ? null : grouped.has(p.id) ? firstOfGroup.get(p.id) : p.name;
        return name ? [{ lonlat: p.lonlat, name, selected: p.id === selected }] : [];
      }),
    );
  }, [map, view, selected]);
}
