import { nearAny, railStationClass, STOP_RULES, type StopClass } from "../../map/stopRules";
import type { FeatureCollection, LonLat, ServiceLine, StationView } from "./types";

/**
 * Purpose: the stations as map points for the station layers (mapLayers `STATION_MARKS`), each with its class
 * from the rulebook (map/stopRules) and whether it is selected.
 * Inputs: the built stations, the drawing's service lines, the stops of the project's other modes, the distance
 * within which a stop counts as the same place (m), and the selected element's id.
 */
export function stationMarks(
  stations: readonly StationView[],
  lines: readonly Pick<ServiceLine, "stations">[],
  otherStops: readonly LonLat[],
  sameplaceM: number,
  selected: number | null,
): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: stations.map((st) => ({
      type: "Feature" as const,
      geometry: { type: "Point", coordinates: st.lonlat },
      properties: {
        id: st.id,
        name: st.name,
        cls: railStationClass(st, lines, nearAny(st.lonlat, otherStops, sameplaceM)),
        selected: st.id === selected,
      },
    })),
  };
}

/**
 * Purpose: the zoom from which each station's platforms take over (by station id), from its class: from there
 * on its marker and the service lines' numbered stops on it are not drawn.
 */
export function shapeZooms(marks: FeatureCollection | null): Map<number, number> {
  const out = new Map<number, number>();
  for (const f of marks?.features ?? []) {
    const shape = STOP_RULES[f.properties.cls as StopClass]?.shape;
    if (shape != null) out.set(f.properties.id as number, shape);
  }
  return out;
}
