/**
 * The project's network as GIS layers: street lines and their stops, railway service lines, stations and
 * tracks, and road depots, each with its attributes. The writers in this folder turn the layers into
 * GeoPackage, Shapefile, GeoJSON and KML (WGS 84, longitude and latitude).
 */
import type { DepotsDoc } from "../depots/types";
import { lineRoutes } from "../railways/lineRoutes";
import type { LinePaths } from "../railways/linePaths";
import type { Network, RailView } from "../railways/types";
import { streetLineColor, type StreetLinesDoc } from "../street-lines/saved";

export type LonLat = [number, number];
export type GeometryKind = "Point" | "LineString" | "Polygon";
export type Value = string | number | null;

/** An attribute column. Names are at most 10 ASCII letters, digits and underscores, so Shapefile keeps them. */
export interface Field {
  name: string;
  type: "text" | "real" | "integer";
}

export interface Feature {
  /** A point, the points of a line, or the outer ring of a polygon (closed: first point = last). */
  geometry: LonLat | LonLat[];
  /** One value per field of the layer. */
  values: Value[];
}

export interface Layer {
  /** Table and file name: lower case ASCII letters and underscores. */
  name: string;
  /** What the layer holds, in English, for the file's metadata. */
  title: string;
  geometry: GeometryKind;
  fields: Field[];
  features: Feature[];
}

export interface ProjectDrawings {
  streetLines: StreetLinesDoc | null;
  railway: Network | null;
  /** The railway as the rail engine builds it (tracks and stations where they are); null without a railway. */
  railView: RailView | null;
  /** Where the railway's lines run as last published (saved with the rail timetable); absent = not published. */
  railPaths?: LinePaths | null;
  depots: DepotsDoc | null;
}

const text = (name: string): Field => ({ name, type: "text" });
const real = (name: string): Field => ({ name, type: "real" });
const integer = (name: string): Field => ({ name, type: "integer" });

/** Purpose: the length of a line in metres on the sphere (haversine). */
export function lineLengthM(line: readonly LonLat[]): number {
  const rad = Math.PI / 180;
  let m = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i]!, line[i + 1]!];
    const h =
      Math.sin(((b[1] - a[1]) * rad) / 2) ** 2 +
      Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(((b[0] - a[0]) * rad) / 2) ** 2;
    m += 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  return m;
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const ok = (p: LonLat | undefined): p is LonLat =>
  !!p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;

function streetLayers(doc: StreetLinesDoc | null): Layer[] {
  const lines: Feature[] = [];
  const stops: Feature[] = [];
  for (const [i, l] of (doc?.lines ?? []).entries()) {
    const v = l.view;
    const name = l.name || `${i + 1}`;
    const dirs = v.directions.length
      ? v.directions
      : [{ direction: 0, legs: v.legs.map((x) => x.index), length_m: v.length_m, time_s: v.time_s }];
    for (const d of dirs) {
      const path = d.legs
        .flatMap((k, j) => {
          const c = v.legs[k]?.coords ?? [];
          return j === 0 ? c : c.slice(1);
        })
        .filter(ok);
      if (path.length < 2) continue;
      lines.push({
        geometry: path,
        values: [
          name,
          l.profile.mode,
          d.direction,
          l.timing.headwayMin,
          l.timing.offPeakHeadwayMin,
          l.vehicle ?? null,
          round1(d.length_m),
          Math.round(d.time_s),
          streetLineColor(l),
        ],
      });
    }
    for (const p of v.points)
      if (p.kind !== "via" && ok(p.lonlat))
        stops.push({
          geometry: p.lonlat,
          values: [p.name || `${p.seq + 1}`, name, l.profile.mode, p.kind, p.seq + 1],
        });
  }
  return [
    {
      name: "street_lines",
      title: "Street lines, one feature per direction",
      geometry: "LineString",
      fields: [
        text("name"),
        text("mode"),
        integer("direction"),
        real("headw_min"),
        real("offpk_min"),
        text("vehicle"),
        real("length_m"),
        integer("run_s"),
        text("colour"),
      ],
      features: lines,
    },
    {
      name: "street_stops",
      title: "Stops of the street lines",
      geometry: "Point",
      fields: [text("name"), text("line"), text("mode"), text("kind"), integer("seq")],
      features: stops,
    },
  ];
}

function railLayers(net: Network | null, view: RailView | null, paths?: LinePaths | null): Layer[] {
  const tracks = (view?.tracks ?? []).filter((t) => t.centre.filter(ok).length >= 2);
  const centres = tracks.map((t) => t.centre.filter(ok));
  const yardOf = new Map<number, string>();
  for (const y of net?.yards ?? []) for (const id of y.tracks) yardOf.set(id, y.name || `${y.id}`);
  const stations = new Map((view?.stations ?? []).filter((s) => ok(s.lonlat)).map((s) => [s.id, s]));
  const lines: Feature[] = [];
  const routes = lineRoutes(net, view, paths);
  for (const l of net?.lines ?? []) {
    const at = l.stations.map((s) => stations.get(s)?.lonlat).filter(ok);
    if (at.length < 2) continue;
    // The route the published timetable picked, one feature per stretch of track (each side of a double track
    // its own); else along the tracks from station to station, through the switches, a straight line where the
    // tracks do not join them.
    for (const part of routes.get(l.id) ?? [at]) {
      const path = part.filter(ok);
      if (path.length < 2) continue;
      lines.push({
        geometry: path,
        values: [
          l.name || l.id,
          net!.mode,
          l.peak_headway_min,
          l.offpeak_headway_min,
          l.vehicle || null,
          l.units,
          at.length,
          round1(lineLengthM(path)),
          l.color,
        ],
      });
    }
  }
  return [
    {
      name: "rail_lines",
      title:
        "Railway service lines along the tracks (a published line: each stretch of track its trains use)",
      geometry: "LineString",
      fields: [
        text("name"),
        text("mode"),
        real("headw_min"),
        real("offpk_min"),
        text("vehicle"),
        integer("units"),
        integer("stations"),
        real("length_m"),
        text("colour"),
      ],
      features: lines,
    },
    {
      name: "rail_stations",
      title: "Railway stations",
      geometry: "Point",
      fields: [text("name"), text("mode"), integer("tracks"), integer("platforms"), real("length_m")],
      features: [...stations.values()].map((s) => ({
        geometry: s.lonlat,
        values: [s.name || `${s.id}`, s.mode, s.tracks, s.platform_edges, round1(s.box_length_m)],
      })),
    },
    {
      name: "rail_tracks",
      title: "Railway tracks (centre lines); storage tracks carry their yard",
      geometry: "LineString",
      fields: [
        integer("id"),
        text("mode"),
        integer("tracks"),
        real("length_m"),
        real("max_kmh"),
        text("yard"),
      ],
      features: tracks.map((t, i) => ({
        geometry: centres[i]!,
        values: [
          t.id,
          t.mode,
          t.tracks,
          round1(t.length_m),
          t.speed?.max_kmh ?? null,
          yardOf.get(t.id) ?? null,
        ],
      })),
    },
  ];
}

function depotLayer(doc: DepotsDoc | null): Layer {
  const features: Feature[] = [];
  for (const d of doc?.depots ?? []) {
    const ring = d.boundary.filter(ok);
    if (ring.length < 3) continue;
    const [first, last] = [ring[0]!, ring[ring.length - 1]!];
    if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]);
    const slots = (d.layout?.lanes ?? []).reduce((n, l) => n + l.slots.length, 0);
    features.push({ geometry: ring, values: [d.name || d.id, d.modes.join(", "), d.gates.length, slots] });
  }
  return {
    name: "depots",
    title: "Road depots (outlines)",
    geometry: "Polygon",
    fields: [text("name"), text("modes"), integer("gates"), integer("slots")],
    features,
  };
}

/**
 * Purpose: the layers of a project's network, each with its attributes. Layers with nothing in them are
 * left out, so an export of a bus-only project holds no empty railway layers.
 */
export function projectLayers(p: ProjectDrawings): Layer[] {
  return [
    ...streetLayers(p.streetLines),
    ...railLayers(p.railway, p.railView, p.railPaths),
    depotLayer(p.depots),
  ].filter((l) => l.features.length);
}

/** Purpose: the box round a layer's features: `[west, south, east, north]`, or null for an empty layer. */
export function layerBox(layer: Layer): [number, number, number, number] | null {
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const f of layer.features)
    for (const p of layer.geometry === "Point" ? [f.geometry as LonLat] : (f.geometry as LonLat[])) {
      box[0] = Math.min(box[0], p[0]);
      box[1] = Math.min(box[1], p[1]);
      box[2] = Math.max(box[2], p[0]);
      box[3] = Math.max(box[3], p[1]);
    }
  return layer.features.length ? box : null;
}
