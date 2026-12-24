import type { MessageKey } from "../../i18n/messages";
import type { SavedDepot } from "../depots/types";
import type { NamedPlace } from "../naming/names";
import type { JunctionSetup, StreetSetup } from "../street-setup/types";
import type { StopBuild } from "./LinePanel";
import type { RouteSurroundings, SavedPoint, SavedStreetLine } from "./saved";
import type { Tool } from "./ToolPalette";
import type { LineView } from "./types";

/** The street line editor's constants and plain helpers, shared by its hooks. */

/** Corridor tiles ("Main roads and railways only") loaded per round, after the tiles on screen. */
export const MAIN_BATCH = 24;

export const EMPTY_VIEW: LineView = {
  points: [],
  legs: [],
  directions: [],
  station_groups: [],
  depot: null,
  depot_trips: [],
  issues: [],
  length_m: 0,
  time_s: 0,
  level_crossings: [],
  crossing_wait_s: 0,
};

/**
 * Purpose: a saved route with its points numbered 1, 2, 3… in order, as an engine that is given the points in
 * order numbers them, so the planner's first change applies to the same points once the engine holds the line.
 */
export function numbered(view: LineView): LineView {
  const ids = new Map(view.points.map((p, i) => [p.id, i + 1]));
  const id = (n: number) => ids.get(n) ?? n;
  return {
    ...view,
    points: view.points.map((p, i) => ({ ...p, id: i + 1 })),
    legs: view.legs.map((l) => ({ ...l, from: id(l.from), to: id(l.to) })),
    directions: view.directions.map((d) => ({ ...d, stops: d.stops.map(id) })),
    station_groups: view.station_groups.map((g) => ({ ...g, stops: g.stops.map(id) })),
    depot_trips: view.depot_trips.map((t) => ({ ...t, stop: id(t.stop) })),
  };
}

export const NO_SURROUNDINGS: RouteSurroundings = { setups: "", delays: "", gates: "", crossings: "" };

export const HINTS: Record<Tool, MessageKey> = {
  select: "street.hint.select",
  add: "street.hint.add",
  stop: "street.hint.stop",
  depot: "street.hint.depot",
};

/** Purpose: the stops of a line as named places for stop naming and station groups. */
export function stopPlaces(view: LineView): NamedPlace[] {
  return view.points
    .filter((p) => p.kind !== "via")
    .map((p) => ({ id: `street:${p.id}`, name: p.name, lonlat: p.lonlat }));
}

export const NO_SETUPS: readonly StreetSetup[] = [];
export const NO_JUNCTIONS: readonly JunctionSetup[] = [];
export const NO_LINES: readonly SavedStreetLine[] = [];
export const NO_DEPOTS: readonly SavedDepot[] = [];
/** The map layer of the project's depots (OtherModesLayer), which a click with the select or add tool picks from. */
export const DEPOT_HIT_LAYER = "om-depot-fill";
/** The id the line being edited goes by among the lines drawn side by side. */
export const OPEN_LINE = "\u0000open";

/** Purpose: a saved stop's length and kerb height, or null when the planner set neither. */
export function buildOf(p: SavedPoint): StopBuild | null {
  const b: StopBuild = {
    ...(p.length_m !== undefined ? { length_m: p.length_m } : {}),
    ...(p.kerb_height_mm !== undefined ? { kerb_height_mm: p.kerb_height_mm } : {}),
  };
  return Object.keys(b).length ? b : null;
}
