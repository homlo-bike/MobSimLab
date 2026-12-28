import type { SavedDepot } from "../depots/types";
import { buildRailView, loadRailEngine } from "../railways/engine";
import type { LinePaths } from "../railways/linePaths";
import { baseTimetable } from "../timetables/scenarioTimetables";
import type { Network, RailEngineLoader, RailView } from "../railways/types";
import { sidedLegs } from "../street-lines/geojson";
import { type SavedStreetLine, streetLineColor } from "../street-lines/saved";
import type { SavedPluginLine } from "../../kits/saved";
import type { Drawing, DrawingKind } from "../../projects/drawings";
import { pinnedFeatures } from "../../workspace/PinnedLayers";

/**
 * Other projects shown as read-only map layers (#319). The planner picks one or more of their other projects
 * (any they can at least view) and which of its elements show; each picked project is a snapshot of its network,
 * saved with this project (drawing kind `other-projects`) for all its members and in its `.mslab` file, until
 * someone refreshes it.
 */

/** The kinds of thing a layer can show, each switched on or off per layer. */
export const LAYER_ELEMENTS = ["lines", "stops", "depots", "tracks"] as const;
export type LayerElement = (typeof LAYER_ELEMENTS)[number];

/** What one snapshot feature is: what a click on it says and how it is drawn. */
export type FeatureKind = "line" | "stop" | "station" | "platform" | "depot" | "track";

export type LonLat = [number, number];

export interface SnapshotFeature {
  type: "Feature";
  properties: {
    kind: FeatureKind;
    /** The line's, stop's, station's or depot's name. */
    name?: string;
    /** A stop: the line it is a stop of. */
    line?: string;
    /** "#rrggbb", lines and stops. */
    color?: string;
    /** Lines side by side on a shared lane or track (map/sideBySide). */
    off?: number;
  };
  geometry:
    | { type: "Point"; coordinates: LonLat }
    | { type: "LineString"; coordinates: LonLat[] }
    | { type: "MultiLineString"; coordinates: LonLat[][] }
    | { type: "Polygon"; coordinates: LonLat[][] };
}

export type Snapshot = Record<LayerElement, SnapshotFeature[]>;

/** One other project shown as a layer. */
export interface OtherProjectLayer {
  projectId: string;
  /** The project's name when the snapshot was taken. */
  name: string;
  show: Record<LayerElement, boolean>;
  /** When the snapshot was taken (ISO 8601). */
  takenAt: string;
  snapshot: Snapshot;
  /** The reader may not open the project: the server left its snapshot out (empty). */
  unavailable?: boolean;
}

/** The project's `other-projects` drawing. */
export interface OtherProjectsDoc {
  layers: OtherProjectLayer[];
}

/** At most this many other projects at once (the API refuses more). */
export const MAX_LAYERS = 10;

/** A layer shows everything until the planner switches something off. */
export const ALL_SHOWN: Record<LayerElement, boolean> = {
  lines: true,
  stops: true,
  depots: true,
  tracks: true,
};

/** Purpose: a coordinate to 6 decimals (about 0.1 m), which keeps the saved snapshot small. */
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
const pt = (p: readonly number[]): LonLat => [r6(p[0]!), r6(p[1]!)];
const path = (ps: readonly (readonly number[])[]): LonLat[] => ps.map(pt);

/** What a snapshot is taken from: the other project's drawings as the API returns them. */
export interface SnapshotSource {
  railway: Network | null;
  railPaths: LinePaths | null;
  streetLines: readonly SavedStreetLine[];
  pluginLines: Record<string, SavedPluginLine>;
  depots: readonly SavedDepot[];
}

/** Purpose: the parts of another project's drawings that a snapshot is taken from. */
export function sourceOf(drawings: Partial<Record<DrawingKind, Drawing>>): SnapshotSource {
  const doc = <T>(k: DrawingKind) => (drawings[k]?.doc ?? null) as T | null;
  // The other project's base scenario's latest Run, as its server runs read it.
  const timetable = baseTimetable(doc("rail-timetable"), doc("scenarios"));
  return {
    railway: doc<Network>("railway"),
    railPaths: timetable?.line_paths ?? null,
    streetLines: doc<{ lines?: SavedStreetLine[] }>("street-lines")?.lines ?? [],
    pluginLines: doc<{ tools?: Record<string, SavedPluginLine> }>("plugin-lines")?.tools ?? {},
    depots: doc<{ depots?: SavedDepot[] }>("depots")?.depots ?? [],
  };
}

/**
 * Purpose: the snapshot of another project's network, by element: its service lines (street, rail, cable car and
 * ferry), its stops and stations (with the platforms), its depots and its railway track.
 * Inputs: the project's drawings and its railway as the railway engine built it (null without a railway).
 */
export function snapshotOf(src: SnapshotSource, view: RailView | null): Snapshot {
  const lines: SnapshotFeature[] = [];
  const stops: SnapshotFeature[] = [];
  // Street lines: their routes as the street tool last worked them out, and their stops.
  const key = (l: SavedStreetLine, i: number) => l.id ?? `line-${i}`;
  const sided = sidedLegs(src.streetLines.map((l, i) => ({ id: key(l, i), view: l.view })));
  src.streetLines.forEach((l, i) => {
    const color = streetLineColor(l);
    for (const f of sided.get(key(l, i))?.features ?? [])
      lines.push({
        type: "Feature",
        properties: { kind: "line", name: l.name, color, off: Number(f.properties.off ?? 0) },
        geometry: { type: "LineString", coordinates: path(f.geometry.coordinates) },
      });
    for (const p of l.view.points)
      if (p.kind !== "via")
        stops.push({
          type: "Feature",
          properties: { kind: "stop", name: p.name, line: l.name, color },
          geometry: { type: "Point", coordinates: pt(p.lonlat) },
        });
  });
  // Rail service lines along the route their timetable picked, else along the drawn tracks.
  const railNames = new Map((src.railway?.lines ?? []).map((l) => [l.id, l.name]));
  const pinned = pinnedFeatures(
    {
      railway: src.railway,
      railPaths: src.railPaths,
      streetLines: [],
      pluginLines: {},
      setups: [],
      junctions: [],
      regions: [],
    },
    view,
  );
  for (const f of pinned.serviceLines) {
    const p = f.properties as { line?: string; color?: string; off?: number };
    lines.push({
      type: "Feature",
      properties: { kind: "line", name: railNames.get(p.line ?? "") ?? "", color: p.color, off: p.off ?? 0 },
      geometry: {
        type: "MultiLineString",
        coordinates: (f.geometry as { coordinates: LonLat[][] }).coordinates.map(path),
      },
    });
  }
  // Cable car and ferry lines: through their stops, or along the water route.
  for (const saved of Object.values(src.pluginLines)) {
    if (!saved.line) continue;
    const { color, name } = saved.line;
    const legs =
      saved.noise?.kit === "water-route"
        ? saved.noise.legs.map((l) => l.path)
        : [saved.line.stops.map((s) => s.lonlat)];
    for (const p of legs)
      if (p.length >= 2)
        lines.push({
          type: "Feature",
          properties: { kind: "line", name, color },
          geometry: { type: "LineString", coordinates: path(p) },
        });
    for (const s of saved.line.stops)
      stops.push({
        type: "Feature",
        properties: { kind: "stop", name: s.name, line: name, color },
        geometry: { type: "Point", coordinates: pt(s.lonlat) },
      });
  }
  // Railway stations and their platforms.
  for (const s of view?.stations ?? [])
    stops.push({
      type: "Feature",
      properties: { kind: "station", name: s.name },
      geometry: { type: "Point", coordinates: pt(s.lonlat) },
    });
  for (const f of view?.layers.platforms?.features ?? [])
    if (f.geometry?.type === "Polygon")
      stops.push({
        type: "Feature",
        properties: { kind: "platform" },
        geometry: { type: "Polygon", coordinates: (f.geometry.coordinates as LonLat[][]).map(path) },
      });
  const tracks: SnapshotFeature[] = [];
  for (const f of view?.layers.tracks?.features ?? [])
    if (f.geometry?.type === "LineString")
      tracks.push({
        type: "Feature",
        properties: { kind: "track" },
        geometry: { type: "LineString", coordinates: path(f.geometry.coordinates as LonLat[]) },
      });
  const depots: SnapshotFeature[] = src.depots
    .filter((d) => d.boundary.length >= 3)
    .map((d) => ({
      type: "Feature",
      properties: { kind: "depot", name: d.name },
      geometry: { type: "Polygon", coordinates: [path([...d.boundary, d.boundary[0]!])] },
    }));
  return { lines, stops, depots, tracks };
}

/**
 * Purpose: take a snapshot of another project: build its railway with the railway engine (for the tracks,
 * stations and rail service lines), then collect what each element shows.
 * Inputs: the other project's drawings. Output: the snapshot. A railway the engine cannot build leaves out its
 * tracks, stations and rail lines rather than failing the whole snapshot.
 */
export async function takeSnapshot(
  drawings: Partial<Record<DrawingKind, Drawing>>,
  loadRail: RailEngineLoader = loadRailEngine,
): Promise<Snapshot> {
  const src = sourceOf(drawings);
  let view: RailView | null = null;
  if (src.railway && (src.railway.tracks.length || src.railway.stations.length)) {
    try {
      view = await buildRailView(src.railway, loadRail);
    } catch {
      view = null;
    }
  }
  return snapshotOf(src, view);
}

/** Purpose: how many things a snapshot holds, for the layer's settings ("3 lines, 41 stops…"). */
export function countsOf(s: Snapshot): { lines: number; stops: number; stations: number; depots: number } {
  const names = (kind: FeatureKind, from: SnapshotFeature[]) =>
    new Set(from.filter((f) => f.properties.kind === kind).map((f) => f.properties.name ?? "")).size;
  return {
    lines: names("line", s.lines),
    stops: names("stop", s.stops),
    stations: s.stops.filter((f) => f.properties.kind === "station").length,
    depots: s.depots.length,
  };
}

/** Purpose: the features a layer shows: those of the elements switched on. */
export function shownFeatures(layer: OtherProjectLayer): SnapshotFeature[] {
  return LAYER_ELEMENTS.filter((e) => layer.show[e]).flatMap((e) => layer.snapshot[e] ?? []);
}

/** Purpose: the points new stops and stations snap to: the stops and stations a layer shows. */
export function snapPointsOf(layer: OtherProjectLayer): { lonlat: LonLat; name: string }[] {
  if (!layer.show.stops) return [];
  return (layer.snapshot.stops ?? []).flatMap((f) =>
    f.geometry.type === "Point" ? [{ lonlat: f.geometry.coordinates, name: f.properties.name ?? "" }] : [],
  );
}
