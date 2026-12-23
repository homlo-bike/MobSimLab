/**
 * The replay of a road run on the map (FR-SIM-06: play, pause, reset, speed; read-only): where each street
 * line vehicle is at a moment, from the worker's tracks (`pack_replay`), drawn as a dot zoomed out and to scale
 * zoomed in (its line's vehicle length and width, turned to its heading), coloured by what it is
 * doing (Project preferences → Visuals): in service on time, late or very late, out of service on the street,
 * or parked in its depot. Between two frames the position is interpolated, through the points it passed (`via`)
 * where the replay has them; a vehicle not yet out stands at its
 * depot slot, and one back in the depot at the slot it parked in, and it drives between the slot and its track,
 * so no vehicle appears or disappears on the map, except the railway's trams, which come onto the streets from
 * their own track and go back to it (`withTrams`). Background cars are not in the replay.
 * Replays of runs made before the stops were recorded have no service times: their vehicles keep their line's
 * colour.
 */
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import type { LonLat } from "../street-lines/types";
import type { VehicleState, VehicleVisuals } from "../../workspace/preferences";
import type { Replay } from "./types";

const SRC = "road-replay";
export const REPLAY_LAYERS = {
  body: "road-replay-body",
  shape: "road-replay-shape",
  outline: "road-replay-outline",
  label: "road-replay-label",
} as const;

/** From this zoom each vehicle is drawn to scale (its length and width, turned to its heading), not as a dot. */
export const TO_SCALE_ZOOM = 15.5;

/** Size of a vehicle whose line gives none (a replay made before sizes were recorded), m, by mode. */
const DEFAULT_SIZE: Record<string, [number, number]> = {
  bus: [12, 2.55],
  trolleybus: [12, 2.55],
  brt: [18, 2.55],
  intercity: [12.5, 2.55],
  tram: [30, 2.65],
  rail: [30, 2.65],
};

/**
 * Purpose: the outline of a vehicle of `length` × `width` m whose front is at `front` and which heads `heading`
 * degrees (compass: 0 north, clockwise), as a closed ring of [lon, lat]. SUMO places a vehicle by its front.
 */
export function vehicleRing(front: LonLat, heading: number, length: number, width: number): LonLat[] {
  const h = (heading * Math.PI) / 180;
  // Unit vectors along the vehicle (forward) and across it (to its right), east and north in metres.
  const [fx, fy] = [Math.sin(h), Math.cos(h)];
  const [rx, ry] = [fy, -fx];
  const mLat = 1 / 111_320;
  const mLon = mLat / Math.max(0.01, Math.cos((front[1] * Math.PI) / 180));
  const at = (along: number, across: number): LonLat => [
    front[0] + (fx * along + rx * across) * mLon,
    front[1] + (fy * along + ry * across) * mLat,
  ];
  const w = width / 2;
  // A slightly narrowed nose shows which way the vehicle faces.
  const ring = [at(0, -w * 0.8), at(0, w * 0.8), at(-0.4, w), at(-length, w), at(-length, -w), at(-0.4, -w)];
  return [...ring, ring[0]!];
}

/** Modes whose replay position is the middle of the vehicle (the rail engine places a train by its middle). */
const BY_MIDDLE = new Set(["rail"]);

/**
 * Purpose: a vehicle's outline as drawn to scale: from its front for street vehicles (SUMO and the street
 * replay place them by their front), around its middle for trains (the rail engine places them by their
 * middle), so a train covers the track it stands on and not the stretch behind it.
 */
export function vehicleShape(
  at: LonLat,
  heading: number,
  length: number,
  width: number,
  mode: string | undefined,
): LonLat[] {
  if (!mode || !BY_MIDDLE.has(mode)) return vehicleRing(at, heading, length, width);
  const h = (heading * Math.PI) / 180;
  const half = length / 2;
  const front: LonLat = [
    at[0] + (Math.sin(h) * half) / (111_320 * Math.max(0.01, Math.cos((at[1] * Math.PI) / 180))),
    at[1] + (Math.cos(h) * half) / 111_320,
  ];
  return vehicleRing(front, heading, length, width);
}

/** Where one vehicle is at a moment. */
export interface VehicleAt {
  id: string;
  line: number;
  number: number;
  lonlat: LonLat;
  heading: number;
  speed_kmh: number;
  /** Battery charge, %; null without a battery. */
  charge: number | null;
  /** In the depot (before pull-out or after pull-in). */
  parked: boolean;
  /** In service (from its first stop to its last), and how late, s (negative: early); null without stop times. */
  service: { in_service: boolean; delay_s: number } | null;
}

/** Stop kinds in a replay vehicle's `st` (worker `replay_stops`). */
const STOP_LAST = 2;

/**
 * Purpose: how many numbers each call takes in the replay's vehicles' `st`: five in a replay with a stop table
 * (the fifth is the call's stop), four in a replay made before stops were recorded.
 */
export function callStride(r: Pick<Replay, "stops">): 4 | 5 {
  return Array.isArray(r.stops) ? 5 : 4;
}

/**
 * Purpose: whether a vehicle is in service at time `t`, and how late it is, from its stops (`st`, `stride`
 * numbers per stop: `callStride`): in service from reaching the first stop of its first trip until leaving the
 * first stop after its last trip. The delay is that of its last departure, or, once the planned departure of the
 * stop it is heading to or standing at has passed, the time since then if that is more. A stop it has no times
 * for while a later stop has been reached (missing from the stop log) does not count. Null without stops.
 */
export function serviceAt(
  st: readonly number[] | undefined,
  t: number,
  stride: 4 | 5 = 4,
): VehicleAt["service"] {
  const n = st ? Math.floor(st.length / stride) : 0;
  if (!st || n === 0) return null;
  const start = st[1]!;
  if (start < 0 || t < start) return { in_service: false, delay_s: 0 };
  let reached = -1;
  for (let i = 0; i < n; i++) if (st[i * stride + 1]! >= 0 && st[i * stride + 1]! <= t) reached = i;
  let delay = 0;
  for (let i = 0; i < n; i++) {
    const o = i * stride;
    const planned = st[o]!;
    const left = st[o + 2]!;
    if (left < 0 && st[o + 1]! < 0 && i < reached) continue;
    if (left >= 0 && left <= t) {
      if (st[o + 3] === STOP_LAST) return { in_service: false, delay_s: 0 };
      delay = left - planned;
    } else {
      delay = Math.max(delay, t - planned);
      break;
    }
  }
  return { in_service: true, delay_s: delay };
}

/** Purpose: what a vehicle is doing, for its colour; null when the replay has no stop times for it. */
export function vehicleState(v: VehicleAt, visuals: VehicleVisuals): VehicleState | null {
  if (v.parked) return "parked";
  if (!v.service) return null;
  if (!v.service.in_service) return "out_of_service";
  const d = v.service.delay_s;
  if (d <= visuals.on_time_min * 60) return "on_time";
  return d <= visuals.late_min * 60 ? "late" : "very_late";
}

const lerpAngle = (a: number, b: number, f: number) => {
  const d = ((((b - a) % 360) + 540) % 360) - 180;
  return (a + d * f + 360) % 360;
};

/**
 * Purpose: the point a share `w` (0 to 1) of the way along a line through points (lon·1e5, lat·1e5 pairs, flat),
 * and the compass bearing there, degrees; null when the line has no length.
 */
function alongCorners(flat: readonly number[], w: number): { at: LonLat; heading: number } | null {
  const n = flat.length / 2;
  const kx = Math.cos(((flat[1]! / 1e5) * Math.PI) / 180);
  const len: number[] = [];
  let total = 0;
  for (let j = 1; j < n; j++) {
    const d = Math.hypot((flat[j * 2]! - flat[j * 2 - 2]!) * kx, flat[j * 2 + 1]! - flat[j * 2 - 1]!);
    len.push(d);
    total += d;
  }
  if (!(total > 0)) return null;
  let left = w * total;
  for (let j = 1; j < n; j++) {
    const d = len[j - 1]!;
    if (left <= d || j === n - 1) {
      const f = d > 0 ? Math.min(1, left / d) : 0;
      const [x0, y0, x1, y1] = [flat[j * 2 - 2]!, flat[j * 2 - 1]!, flat[j * 2]!, flat[j * 2 + 1]!];
      const heading = ((Math.atan2((x1 - x0) * kx, y1 - y0) * 180) / Math.PI + 360) % 360;
      return { at: [x0 + (x1 - x0) * f, y0 + (y1 - y0) * f], heading };
    }
    left -= d;
  }
  return null;
}

/** Colour of the railway's trams in the replay (the railway's lines have no colour in the road run). */
export const TRAM_COLOR = "#7c3aed";

/**
 * Purpose: the replay with the railway's trams on the streets (`trams`) as lines and vehicles like the street
 * lines', so the map, the pop-ups and the picks treat them alike. Each tram line is a line of mode `tram` after
 * the street lines; each stay of a tram on a street is a vehicle drawn only while there (`only_on_track`): it
 * comes from the railway's own track and goes back to it, so a tram's number counts its stays on streets, not
 * the trams (one tram on two stretches has two numbers). The result has no `trams` left, so it is applied once.
 * A replay without trams is returned as it is.
 */
export function withTrams(r: Replay): Replay {
  if (!r.trams?.length) return r;
  const { trams, ...rest } = r;
  const first = r.lines.reduce((m, l) => Math.max(m, l.index + 1), 0);
  const names = [...new Set(r.trams.map((x) => x.line))];
  const index = new Map(names.map((n, i) => [n, first + i]));
  const count = new Map<string, number>();
  return {
    ...rest,
    lines: [
      ...r.lines,
      ...names.map((name) => ({ index: index.get(name)!, name, color: TRAM_COLOR, mode: "tram" })),
    ],
    vehicles: [
      ...r.vehicles,
      ...trams.map((x, i) => {
        const number = (count.get(x.line) ?? 0) + 1;
        count.set(x.line, number);
        const s: number[] = [];
        for (let k = 0; k + 3 < x.s.length; k += 4)
          s.push(x.s[k]!, x.s[k + 1]!, x.s[k + 2]!, x.s[k + 3]!, -1);
        return {
          id: `tram:${i}`,
          line: index.get(x.line)!,
          number,
          slot_out: null,
          slot_in: null,
          f0: x.f0,
          s,
          only_on_track: true,
        };
      }),
    ],
  };
}

/** Purpose: the first and last second the replay covers. */
export function replaySpan(r: Replay): [number, number] {
  return [r.begin, r.begin + Math.max(0, r.frames - 1) * r.frame_s];
}

/**
 * Purpose: every vehicle's place at time `t` (s after midnight). Vehicles never appear or disappear: before
 * its first frame a vehicle stands at its depot slot, or where its track starts when it has none, and after its
 * last frame at the slot it parked in, or where its track ends. Over the frame before the first and the frame
 * after the last it moves between the slot and its track, so it does not jump either. Only a vehicle with no
 * track and no slot is left out.
 */
export function vehiclesAt(r: Replay, t: number): VehicleAt[] {
  const out: VehicleAt[] = [];
  const f = (t - r.begin) / r.frame_s;
  const stride = callStride(r);
  for (const v of r.vehicles) {
    const n = Math.floor(v.s.length / 5);
    const base = { id: v.id, line: v.line, number: v.number, service: serviceAt(v.st, t, stride) };
    const s = v.s;
    /** The vehicle's place at sample i (from its first frame), standing. */
    const still = (i: number, parked: boolean): VehicleAt => ({
      ...base,
      lonlat: [s[i * 5]! / 1e5, s[i * 5 + 1]! / 1e5],
      heading: s[i * 5 + 2]!,
      speed_kmh: 0,
      charge: s[i * 5 + 4]! >= 0 ? s[i * 5 + 4]! : null,
      parked,
    });
    /** Standing at a slot, facing the way the track starts or ends there (index i), else north. */
    const atSlot = (slot: LonLat, i: number | null): VehicleAt => ({
      ...base,
      lonlat: slot,
      heading: i === null ? 0 : s[i * 5 + 2]!,
      speed_kmh: 0,
      charge: i === null || s[i * 5 + 4]! < 0 ? null : s[i * 5 + 4]!,
      parked: true,
    });
    /** On the way between a slot and the track's end sample i, a share w (0: at the slot) of the way. */
    const fromSlot = (slot: LonLat, i: number, w: number): VehicleAt => {
      const p = still(i, false);
      return {
        ...p,
        lonlat: [slot[0] + (p.lonlat[0] - slot[0]) * w, slot[1] + (p.lonlat[1] - slot[1]) * w],
      };
    };
    if (v.f0 < 0 || n === 0) {
      if (v.slot_out) out.push(atSlot(v.slot_out, null));
      continue;
    }
    // A tram on a street is there only while on its track.
    if (v.only_on_track && (f < v.f0 || f > v.f0 + n - 1)) continue;
    if (f < v.f0) {
      // Not out yet: parked at its slot, and out of it over the frame before its first.
      if (!v.slot_out) out.push(still(0, true));
      else if (f <= v.f0 - 1) out.push(atSlot(v.slot_out, 0));
      else out.push(fromSlot(v.slot_out, 0, f - (v.f0 - 1)));
      continue;
    }
    const k = f - v.f0;
    if (k > n - 1) {
      // Back: into the slot it parks in over the frame after its last, then parked there.
      const at = v.slot_in ?? null;
      if (!at) out.push(still(n - 1, false));
      else if (k >= n) out.push(atSlot(at, n - 1));
      else out.push(fromSlot(at, n - 1, 1 - (k - (n - 1))));
      continue;
    }
    const i = Math.floor(k);
    const w = k - i;
    const a = i * 5;
    const b = Math.min(n - 1, i + 1) * 5;
    const via = w > 0 ? v.via?.[i + 1] : undefined;
    const on = via?.length ? alongCorners([s[a]!, s[a + 1]!, ...via, s[b]!, s[b + 1]!], w) : null;
    out.push({
      ...base,
      lonlat: on
        ? [on.at[0] / 1e5, on.at[1] / 1e5]
        : [(s[a]! + (s[b]! - s[a]!) * w) / 1e5, (s[a + 1]! + (s[b + 1]! - s[a + 1]!) * w) / 1e5],
      heading: on?.heading ?? lerpAngle(s[a + 2]!, s[b + 2]!, w),
      speed_kmh: s[a + 3]! + (s[b + 3]! - s[a + 3]!) * w,
      charge: s[a + 4]! >= 0 ? s[a + 4]! : null,
      parked: false,
    });
  }
  return out;
}

/** Purpose: a line's vehicle length and width in a replay, m; its mode's usual size in replays without them. */
export function replaySize(r: Replay, line: number): [number, number] {
  const l = r.lines.find((x) => x.index === line);
  const d = DEFAULT_SIZE[l?.mode ?? "bus"] ?? DEFAULT_SIZE.bus!;
  return [l?.length_m ?? d[0], l?.width_m ?? d[1]];
}

/** Purpose: whether the replay has the vehicles' stop times, so it can colour them by service and delay. */
export function hasServiceTimes(r: Replay): boolean {
  return r.vehicles.some((v) => Array.isArray(v.st) && v.st.length > 0);
}

/**
 * Purpose: the vehicles as GeoJSON points, coloured by what they are doing (`visuals`); a vehicle without stop
 * times on the street keeps its line's colour.
 */
export function replayGeoJson(r: Replay, t: number, visuals: VehicleVisuals) {
  const color = new Map(r.lines.map((l) => [l.index, l.color]));
  const name = new Map(r.lines.map((l) => [l.index, l.name]));
  const mode = new Map(r.lines.map((l) => [l.index, l.mode]));
  const size = new Map(
    r.lines.map((l) => {
      const d = DEFAULT_SIZE[l.mode] ?? DEFAULT_SIZE.bus!;
      return [l.index, [l.length_m ?? d[0], l.width_m ?? d[1]] as const];
    }),
  );
  return {
    type: "FeatureCollection" as const,
    features: vehiclesAt(r, t).flatMap((v) => {
      const state = vehicleState(v, visuals);
      const properties = {
        id: v.id,
        color: state ? visuals.colors[state] : (color.get(v.line) ?? "#d2392c"),
        state: state ?? "line",
        heading: v.heading,
        parked: v.parked,
        label: `${name.get(v.line) ?? ""} ${v.number}`.trim(),
      };
      const [length, width] = size.get(v.line) ?? DEFAULT_SIZE.bus!;
      return [
        { type: "Feature" as const, properties, geometry: { type: "Point" as const, coordinates: v.lonlat } },
        {
          type: "Feature" as const,
          properties,
          geometry: {
            type: "Polygon" as const,
            coordinates: [vehicleShape(v.lonlat, v.heading, length, width, mode.get(v.line))],
          },
        },
      ];
    }),
  };
}

/** Purpose: add the replay's source and layers to the map once. */
export function ensureReplayLayers(map: MapLibreMap) {
  if (!map.getSource(SRC))
    map.addSource(SRC, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  if (!map.getLayer(REPLAY_LAYERS.shape))
    map.addLayer({
      id: REPLAY_LAYERS.shape,
      type: "fill",
      source: SRC,
      minzoom: TO_SCALE_ZOOM,
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: {
        "fill-color": ["get", "color"],
        "fill-opacity": ["match", ["get", "state"], "line", ["case", ["get", "parked"], 0.45, 1], 1],
      },
    });
  if (!map.getLayer(REPLAY_LAYERS.outline))
    map.addLayer({
      id: REPLAY_LAYERS.outline,
      type: "line",
      source: SRC,
      minzoom: TO_SCALE_ZOOM,
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: { "line-color": "#ffffff", "line-width": 1 },
    });
  if (!map.getLayer(REPLAY_LAYERS.body))
    map.addLayer({
      id: REPLAY_LAYERS.body,
      type: "circle",
      source: SRC,
      // A dot while zoomed out; to scale (above) from TO_SCALE_ZOOM.
      maxzoom: TO_SCALE_ZOOM,
      filter: ["==", ["geometry-type"], "Point"],
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 3, 16, 7, 19, 12],
        "circle-color": ["get", "color"],
        "circle-opacity": ["match", ["get", "state"], "line", ["case", ["get", "parked"], 0.45, 1], 1],
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 1.5,
      },
    });
  if (!map.getLayer(REPLAY_LAYERS.label))
    map.addLayer({
      id: REPLAY_LAYERS.label,
      type: "symbol",
      source: SRC,
      minzoom: 15,
      filter: ["all", ["==", ["geometry-type"], "Point"], ["!", ["get", "parked"]]],
      layout: {
        "text-field": ["get", "label"],
        "text-size": 11,
        "text-offset": [0, 1.2],
        "text-anchor": "top",
        "text-allow-overlap": false,
      },
      paint: { "text-color": "#0f172a", "text-halo-color": "#ffffff", "text-halo-width": 1.5 },
    });
}

/** Purpose: show the vehicles at time `t`. */
export function setReplayTime(map: MapLibreMap, r: Replay, t: number, visuals: VehicleVisuals) {
  (map.getSource(SRC) as GeoJSONSource | undefined)?.setData(replayGeoJson(r, t, visuals) as never);
}

/** Purpose: remove the replay from the map. */
export function removeReplayLayers(map: MapLibreMap) {
  for (const l of Object.values(REPLAY_LAYERS)) if (map.getLayer(l)) map.removeLayer(l);
  if (map.getSource(SRC)) map.removeSource(SRC);
}
