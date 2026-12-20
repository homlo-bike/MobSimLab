/**
 * More schematic maps of one project (one per mode, say): each draws only the mode layers it is given, laid out
 * for those lines alone, with its own station moves, labels, zones, styles and title. They are kept inside the
 * project's schematic document (`SchematicDoc.views`), whose own edits stay the main map's.
 */
import type { SchematicDoc } from "./common";
import { LAYERS, type Layer, type SchematicNetwork } from "./lines";

/** One more map of the project: its own edits, a name and the mode layers it draws. */
export interface SchematicView extends Omit<SchematicDoc, "views" | "thumb" | "hidden"> {
  id: string;
  name: string;
  /** The mode layers the map draws. */
  layers: Layer[];
}

/**
 * The look of the main map a new map starts from. Station moves, label places, zones, placed marks and the
 * layout are not taken: they belong to the main map's layout, which a map of fewer lines does not share.
 */
const LOOK = [
  "statuses",
  "straighten",
  "curves",
  "snap",
  "symbols",
  "features",
  "water",
  "straightRivers",
  "labelSize",
  "longRun",
  "mapStyle",
  "stationShape",
  "lineStyles",
  "logo",
  "riverStyle",
  "interchangeGap",
] as const satisfies readonly (keyof SchematicDoc)[];

/** Purpose: the project's other maps, as saved (an empty list when there are none or the list is damaged). */
export function viewsOf(doc: SchematicDoc | null | undefined): SchematicView[] {
  const list = doc?.views;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (v): v is SchematicView =>
      !!v && typeof v.id === "string" && typeof v.name === "string" && Array.isArray(v.layers),
  );
}

/**
 * Purpose: a new map that draws `layers`, named `name`, with the main map's look (`LOOK`).
 * Output: the map; its id is unique among `doc`'s maps.
 */
export function newView(doc: SchematicDoc, layers: readonly Layer[], name: string): SchematicView {
  const taken = new Set(viewsOf(doc).map((v) => v.id));
  let id = `v${Date.now().toString(36)}`;
  for (let k = 2; taken.has(id); k++) id = `v${Date.now().toString(36)}${k}`;
  const look: Partial<SchematicDoc> = {};
  for (const k of LOOK) if (doc[k] !== undefined) (look as Record<string, unknown>)[k] = doc[k];
  return {
    ...look,
    pins: {},
    labels: {},
    id,
    name,
    layers: LAYERS.filter((l) => layers.includes(l)),
  };
}

/**
 * Purpose: the schematic document with map `id`'s edits replaced by `next` (the map's own id, name and layers
 * kept unless `next` changes them). A card picture or a list of maps in `next` is dropped: those are the main
 * map's.
 */
export function putView(
  doc: SchematicDoc,
  id: string,
  next: Partial<SchematicView> & Partial<SchematicDoc>,
): SchematicDoc {
  const rest: Partial<SchematicDoc> & Partial<SchematicView> = { ...next };
  delete rest.thumb;
  delete rest.views;
  delete rest.hidden;
  return {
    ...doc,
    views: viewsOf(doc).map((v) => (v.id === id ? { ...v, ...rest, id } : v)),
  };
}

/** Purpose: the schematic document without map `id`. */
export function dropView(doc: SchematicDoc, id: string): SchematicDoc {
  const views = viewsOf(doc).filter((v) => v.id !== id);
  const rest = { ...doc };
  delete rest.views;
  return views.length ? { ...rest, views } : rest;
}

/**
 * Purpose: the part of a network a map of `layers` draws: the lines of those layers and the stations they stop
 * at, numbered afresh. A station keeps the stops of the drawn lines (all of them when none of its stops is on
 * one, which does not happen for a station a drawn line stops at).
 */
export function onlyLayers(net: SchematicNetwork, layers: readonly Layer[]): SchematicNetwork {
  const want = new Set(layers);
  const lines = net.lines.filter((l) => want.has(l.layer));
  if (lines.length === net.lines.length) return net;
  const used = [...new Set(lines.flatMap((l) => l.stops))].sort((a, b) => a - b);
  const to = new Map(used.map((old, i) => [old, i]));
  const parts = new Set(lines.flatMap((l) => l.partIds));
  return {
    stations: used.map((old) => {
      const st = net.stations[old]!;
      const own = st.parts.filter((p) => parts.has(p.id));
      return own.length && own.length < st.parts.length ? { ...st, parts: own } : st;
    }),
    // The corridors a line shares with others are worked out again for the lines drawn (`withCorridors`).
    lines: lines.map((l) => {
      const out = { ...l, stops: l.stops.map((i) => to.get(i)!) };
      delete out.through;
      delete out.calls;
      return out;
    }),
  };
}
