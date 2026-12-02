import { nearAny, railStationClass } from "../../map/stopRules";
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
