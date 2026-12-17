import { MAP_CURSOR } from "../../map/mapCursor";
import type { RailTool } from "./railPanelTypes";

/** The map's pointer with each railway tool (none: Select and move keeps the map's grab hand). */
export const RAIL_TOOL_CURSOR: Record<RailTool, string | null> = {
  select: null,
  station: MAP_CURSOR.pin,
  track: MAP_CURSOR.draw,
  turnout: MAP_CURSOR.aim,
  crossover: MAP_CURSOR.aim,
  signal: MAP_CURSOR.aim,
  changeover: MAP_CURSOR.aim,
  split: MAP_CURSOR.split,
  takeover: MAP_CURSOR.aim,
  line: MAP_CURSOR.aim,
};
