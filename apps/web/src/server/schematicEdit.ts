/**
 * The Schematic tab for an agent: the network diagram's stations where the layout puts them, and the planner's
 * edits (moved stations, label places, name rotation, station statuses, tariff zones and landmarks, the diagram's
 * switches), read and changed as the tab does. Positions are metres east and north of the diagram's origin, the
 * unit the tab keeps them in.
 */
import {
  LABEL_SIZE_MAX,
  LABEL_SIZE_MIN,
  type SchematicArea,
  type SchematicDoc,
} from "../features/schematic/common";
import {
  defaultOrigin,
  layout,
  DEFAULT_LONG_RUN,
  LONG_RUN_CHOICES,
  type Pt,
} from "../features/schematic/layout";
import { LAYERS, type Layer, type SchematicNetwork } from "../features/schematic/lines";
import { STATION_STATUSES, type StationStatus } from "../features/stations/features";

/** The diagram's switches an agent may set, as the tab's toolbar has them. */
const SWITCHES = [
  "straighten",
  "curves",
  "snap",
  "symbols",
  "features",
  "water",
  "straightRivers",
  "showAreas",
] as const;
type Switch = (typeof SWITCHES)[number];

/** Most stations listed by one read. */
export const MAX_SCHEMATIC_STATIONS = 2000;

export type SchematicAsk =
  | { action: "read"; search?: string }
  | {
      action: "set";
      /** Station key or name → position [x, y] (m from the origin), or null back to where the layout puts it. */
      move?: Record<string, Pt | null>;
      /** Station → label place 0–7 (clockwise from east), or null for automatic. */
      labels?: Record<string, number | null>;
      /** Station → name rotation, degrees −90 to 90, or null (0). */
      rotate?: Record<string, number | null>;
      /** Station → statuses, or null for none. */
      statuses?: Record<string, StationStatus[] | null>;
      switches?: Partial<Record<Switch, boolean>>;
      label_size?: number | null;
      long_run?: number | null;
      hidden_layers?: Layer[];
      /** Add or change a zone or landmark (by id); points in metres from the origin. */
      areas?: (Partial<SchematicArea> & { id?: string })[];
      remove_areas?: string[];
      /** Clear every moved station and label place, as the tab's Reset does. */
      reset?: boolean;
    };

export interface SchematicDone {
  /** The schematic to save (null for a read). */
  doc: SchematicDoc | null;
  origin: [number, number];
  /** The diagram's typical section length, m: one step of the grid. */
  unit_m: number;
  stations: {
    key: string;
    name: string;
    lines: string[];
    at: Pt;
    moved: boolean;
    label?: number;
    rotate?: number;
    statuses?: StationStatus[];
  }[];
  lines: { id: string; name: string; mode: string; layer: Layer; stations: number }[];
  areas: SchematicArea[];
  settings: Record<string, unknown>;
  truncated?: boolean;
  changed?: string[];
}

const round = (v: number) => Math.round(v * 10) / 10;

/** Purpose: a station's key from its key or name. Throws naming near stations when there is none. */
function stationKey(net: SchematicNetwork, s: string): string {
  if (net.stations.some((st) => st.key === s)) return s;
  const k = s.trim().toLowerCase();
  const found = net.stations.filter((st) => st.name.trim().toLowerCase() === k);
  if (found.length === 1) return found[0]!.key;
  if (found.length > 1)
    throw new Error(`several stations are called ${s}: use a key (${found.map((st) => st.key).join(", ")})`);
  throw new Error(`the diagram has no station ${s}; read_schematic lists them`);
}

/** Purpose: the diagram as an agent reads it. */
function readOf(net: SchematicNetwork, doc: SchematicDoc, search?: string): Omit<SchematicDone, "doc"> {
  const origin = doc.origin ?? defaultOrigin(net);
  const { pos, unit } = layout(
    net,
    origin,
    doc.pins,
    doc.straighten !== false,
    doc.longRun ?? DEFAULT_LONG_RUN,
  );
  const linesAt = new Map<number, string[]>();
  for (const l of net.lines)
    for (const i of new Set(l.stops)) linesAt.set(i, [...(linesAt.get(i) ?? []), l.name]);
  const q = search?.trim().toLowerCase();
  const all = net.stations
    .map((st, i) => ({
      key: st.key,
      name: st.name,
      lines: linesAt.get(i) ?? [],
      at: [round(pos[i]![0]), round(pos[i]![1])] as Pt,
      moved: st.key in doc.pins,
      ...(doc.labels[st.key] !== undefined ? { label: doc.labels[st.key] } : {}),
      ...(doc.rotate?.[st.key] ? { rotate: doc.rotate[st.key] } : {}),
      ...(doc.statuses?.[st.key]?.length ? { statuses: doc.statuses[st.key] } : {}),
    }))
    .filter(
      (s) => !q || s.name.toLowerCase().includes(q) || s.lines.some((l) => l.toLowerCase().includes(q)),
    );
  return {
    origin: [origin[0], origin[1]],
    unit_m: round(unit),
    stations: all.slice(0, MAX_SCHEMATIC_STATIONS),
    lines: net.lines.map((l) => ({
      id: l.id,
      name: l.name,
      mode: l.mode,
      layer: l.layer,
      stations: l.stops.length,
    })),
    areas: doc.areas ?? [],
    settings: {
      ...Object.fromEntries(SWITCHES.map((s) => [s, doc[s] !== false])),
      label_size: doc.labelSize ?? null,
      long_run: doc.longRun ?? DEFAULT_LONG_RUN,
      hidden_layers: doc.hidden ?? [],
    },
    ...(all.length > MAX_SCHEMATIC_STATIONS ? { truncated: true } : {}),
  };
}

/** Purpose: one station-keyed record changed: a value set, or the key taken out for null. */
function keyed<T>(
  net: SchematicNetwork,
  cur: Record<string, T> | undefined,
  ask: Record<string, T | null>,
  check: (v: T) => void,
): Record<string, T> {
  const out = { ...(cur ?? {}) };
  for (const [s, v] of Object.entries(ask)) {
    const key = stationKey(net, s);
    if (v === null) delete out[key];
    else {
      check(v);
      out[key] = v;
    }
  }
  return out;
}

/**
 * Purpose: carry out an agent's Schematic step. Inputs: the network the diagram draws, the saved schematic, the ask.
 * Output: the schematic to save (null for a read) and the diagram as it is now. Throws with a message for the agent.
 */
export function schematicChange(
  net: SchematicNetwork,
  saved: SchematicDoc | null,
  ask: SchematicAsk,
): SchematicDone {
  const cur: SchematicDoc = saved ?? { pins: {}, labels: {} };
  if (ask.action === "read") return { doc: null, ...readOf(net, cur, ask.search) };
  if (!net.stations.length) throw new Error("the project has no lines for the diagram yet");
  const doc: SchematicDoc = { ...cur, pins: { ...cur.pins }, labels: { ...cur.labels } };
  const changed: string[] = [];
  if (ask.reset) {
    doc.pins = {};
    doc.labels = {};
    changed.push("reset");
  }
  if (ask.move) {
    doc.origin ??= defaultOrigin(net);
    doc.pins = keyed(net, doc.pins, ask.move, ([x, y]) => {
      if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 1e7 || Math.abs(y) > 1e7)
        throw new Error("a position is [x, y] in metres from the diagram's origin");
    });
    changed.push("move");
  }
  if (ask.labels) {
    doc.labels = keyed(net, doc.labels, ask.labels, (v) => {
      if (!Number.isInteger(v) || v < 0 || v > 7)
        throw new Error("a label place is 0 to 7, clockwise from east");
    });
    changed.push("labels");
  }
  if (ask.rotate) {
    doc.rotate = keyed(net, doc.rotate, ask.rotate, (v) => {
      if (!(v >= -90 && v <= 90)) throw new Error("a name rotation is −90 to 90 degrees");
    });
    changed.push("rotate");
  }
  if (ask.statuses) {
    doc.statuses = keyed(net, doc.statuses, ask.statuses, (v) => {
      const bad = v.find((s) => !(STATION_STATUSES as readonly string[]).includes(s));
      if (bad) throw new Error(`a station status is one of ${STATION_STATUSES.join(", ")}`);
    });
    changed.push("statuses");
  }
  if (ask.switches) {
    for (const [k, v] of Object.entries(ask.switches)) {
      if (!(SWITCHES as readonly string[]).includes(k))
        throw new Error(`the switches are ${SWITCHES.join(", ")}`);
      doc[k as Switch] = v;
    }
    changed.push("switches");
  }
  if (ask.label_size !== undefined) {
    if (ask.label_size === null) delete doc.labelSize;
    else if (!(ask.label_size >= LABEL_SIZE_MIN && ask.label_size <= LABEL_SIZE_MAX))
      throw new Error(`label_size is ${LABEL_SIZE_MIN} to ${LABEL_SIZE_MAX} px`);
    else doc.labelSize = Math.round(ask.label_size);
    changed.push("label_size");
  }
  if (ask.long_run !== undefined) {
    if (ask.long_run === null) delete doc.longRun;
    else if (!(LONG_RUN_CHOICES as readonly number[]).includes(ask.long_run))
      throw new Error(`long_run is one of ${LONG_RUN_CHOICES.join(", ")} (0 keeps ground lengths)`);
    else doc.longRun = ask.long_run;
    changed.push("long_run");
  }
  if (ask.hidden_layers) {
    const bad = ask.hidden_layers.find((l) => !(LAYERS as readonly string[]).includes(l));
    if (bad) throw new Error(`the diagram's layers are ${LAYERS.join(", ")}`);
    doc.hidden = [...new Set(ask.hidden_layers)];
    changed.push("hidden_layers");
  }
  if (ask.areas?.length || ask.remove_areas?.length) {
    let areas = [...(doc.areas ?? [])];
    for (const id of ask.remove_areas ?? []) {
      if (!areas.some((a) => a.id === id)) throw new Error(`no zone or landmark ${id}`);
      areas = areas.filter((a) => a.id !== id);
    }
    for (const a of ask.areas ?? []) {
      const at = a.id ? areas.findIndex((x) => x.id === a.id) : -1;
      if (a.id && at < 0) throw new Error(`no zone or landmark ${a.id}; leave id out to add one`);
      const next = {
        ...(at >= 0 ? areas[at] : { id: `area-${Date.now().toString(36)}-${areas.length}` }),
        ...a,
      };
      if (!next.name || !next.kind || !next.color || !next.points)
        throw new Error("a new zone or landmark needs name, kind (zone or landmark), color and points");
      if (!/^#[0-9a-fA-F]{6}$/.test(next.color)) throw new Error("color is #rrggbb");
      if (next.points.length < 3) throw new Error("a zone or landmark has at least 3 corners");
      if (at >= 0) areas[at] = next as SchematicArea;
      else areas.push(next as SchematicArea);
    }
    if (areas.length > 200) throw new Error("the diagram has at most 200 zones and landmarks");
    doc.origin ??= defaultOrigin(net);
    doc.areas = areas;
    if (ask.areas?.length) doc.showAreas = true;
    changed.push("areas");
  }
  if (!changed.length) throw new Error("nothing to change");
  // The thumbnail is drawn again by the tab next time it shows the diagram.
  return { doc, ...readOf(net, doc), changed };
}
