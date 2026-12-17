import { nearAny, railStationClass, STOP_RULES, type StopClass } from "../../map/stopRules";
import { RAIL_LEVELS } from "../../workspace/preferences";
import type { FeatureCollection, Level, LonLat, ServiceLine, StationView } from "./types";

/**
 * Purpose: the stations as map points for the station layers (mapLayers `STATION_MARKS`), each with its class
 * from the rulebook (map/stopRules), whether it is selected and its level's drawing order `z` (its colour).
 * Inputs: the built stations, the drawing's service lines, the stops of the project's other modes, the distance
 * within which a stop counts as the same place (m), the selected element's id and the drawing's stations (their
 * levels).
 */
export function stationMarks(
  stations: readonly StationView[],
  lines: readonly Pick<ServiceLine, "stations">[],
  otherStops: readonly LonLat[],
  sameplaceM: number,
  selected: number | null,
  levels: readonly { id: number; level: Level }[] = [],
): FeatureCollection {
  const z = new Map(levels.map((s) => [s.id, RAIL_LEVELS.indexOf(s.level)]));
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
        z: z.get(st.id) ?? RAIL_LEVELS.indexOf("street"),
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
