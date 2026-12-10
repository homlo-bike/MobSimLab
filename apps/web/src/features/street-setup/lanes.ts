import { startEngine } from "../../shell/serverWorker";
import type { VehicleSpec } from "../depots/types";
import type { StreetSetup } from "./types";

/** The side traffic drives on (Project preferences, `street.driving_side`). */
export type TrafficSide = "right" | "left";

/** Lanes and junctions are drawn from this map zoom; below it they are too small to read. */
export const LANE_MIN_ZOOM = 16;

/** What a lane is (Rust `street_geometry::LaneKind`). */
export type LaneKind =
  | "traffic"
  | "bus"
  | "bike"
  | "tram"
  /** A tram lane from the planner's setup on a street without tram rails in OSM: an empty strip (lane shapes only). */
  | "tram_space"
  | "pavement"
  | "footway"
  | "shared_use"
  | "parking"
  | "kerb"
  | "buffer"
  | "construction"
  | "island"
  | "green";

/** Whether a road runs at ground level, on a bridge or in a tunnel (Rust `street_geometry::Structure`). */
export type Structure = "ground" | "bridge" | "tunnel";

/** A line on the street (Rust `street_geometry::LineKind`). */
export type LineKind = "lane" | "centre" | "rails";

/** One lane across a street (Rust `street_geometry::LaneProfile`): which way it runs along the OSM way, its
 * width in metres, and whether tram rails run along it. */
export interface LaneProfile {
  kind: LaneKind;
  dir: "forward" | "backward";
  width: number;
  rails: boolean;
}

/** The traffic control OSM maps at a junction (Rust `street_geometry::junction::Control`). */
export type OsmControl = "none" | "signals" | "two_way_stop" | "all_way_stop";

/**
 * One street where it meets a junction, looking into it (Rust `street_geometry::junction::Approach`), with the
 * shapes of every control type; paths and rings flat `[lon, lat, …]`, empty where the street has none.
 */
export interface JunctionApproach {
  way: number;
  /** Across the street at the junction's edge, left kerb to right kerb. */
  across: number[];
  /** Across the lanes coming in, behind the crossing. */
  stop_line: number[];
  /** The crossing band (where the street has a sidewalk on both sides). */
  crossing: number[];
  /** The stripes of a zebra crossing. */
  zebra: number[][];
  /** Where a sign or signal head stands, `[lon, lat]`. */
  sign: number[];
  walk_left: boolean;
  walk_right: boolean;
  /** OSM maps a stop sign on this street. */
  osm_stop: boolean;
}

/**
 * One junction shape with its OSM nodes and ways; `crossing` where at least three roads meet (the ones that may
 * have traffic control), `signals` where OSM maps traffic lights. The fields after `structure` came later: an
 * older engine leaves them out.
 */
export interface JunctionGeometry {
  ring: number[];
  nodes: number[];
  ways: number[];
  crossing: boolean;
  signals: boolean;
  structure?: Structure;
  /** The sidewalk corners, drawn as pavement (rings). */
  corners?: number[][];
  approaches?: JunctionApproach[];
  osm_control?: OsmControl;
  /** OSM maps a zebra crossing here. */
  osm_zebra?: boolean;
}

/** Lane and junction shapes (Rust `street_geometry::Geometry`); rings and paths are flat `[lon, lat, …]`. */
export interface LaneGeometry {
  /** `structure` missing: ground. */
  lanes: { kind: LaneKind; way: number; layer: number; structure?: Structure; ring: number[] }[];
  /**
   * Junction shapes with their OSM nodes and ways; `crossing` where at least three roads meet (the ones
   * that may have traffic lights), `signals` where OSM maps traffic lights.
   */
  junctions: JunctionGeometry[];
  lines: { kind: LineKind; layer: number; structure?: Structure; path: number[] }[];
  /** The lanes of each street way, left to right looking along the way. */
  roads: { way: number; lanes: LaneProfile[] }[];
  driving_side: "right" | "left";
}

/** Builds lane shapes for the street tiles it was given. */
export interface LaneEngine {
  /** Hands over one street tile (OSM XML), once. */
  addTile(key: string, xml: string): void;
  /**
   * The shapes of the given tiles with the setups applied, traffic keeping to `side` (Project preferences);
   * `null` when none of them has streets.
   */
  build(
    keys: readonly string[],
    setups: readonly StreetSetup[],
    side: TrafficSide,
  ): Promise<LaneGeometry | null>;
  /**
   * The swept path of a street line's vehicle at its turns and stops (#292), checked against the lanes of the
   * given tiles with the setups applied; `input` is `street_geometry::swept::SweptInput`.
   */
  swept(
    keys: readonly string[],
    setups: readonly StreetSetup[],
    side: TrafficSide,
    input: SweptInput,
  ): Promise<SweptOutput>;
  dispose(): void;
}

/** What the vehicle's body runs into (Rust `street_geometry::swept::ConflictKind`). */
export type SweptConflictKind = "kerb" | "parked" | "oncoming" | "lane";

/** The vehicle a swept path is drawn for (Rust `depot_layout::vehicle::VehicleSpec`). */
export type SweptVehicle = VehicleSpec;

/** A street line seen by the swept path check (Rust `street_geometry::swept::SweptInput`). */
export interface SweptInput {
  vehicle: SweptVehicle;
  turning_circle_m: number;
  clearance_m: number;
  /** Each leg's route in its lane, `[lon, lat]`. */
  legs: [number, number][][];
  /** The stops; `recess`: the bay ring the vehicle pulls into, where it has one. */
  stops: { id: number; lonlat: [number, number]; recess?: [number, number][] | null }[];
}

/** One turn or stop with the vehicle's swept path (Rust `street_geometry::swept::Place`). */
export interface SweptPlace {
  kind: "turn" | "stop";
  /** The stop's id at a stop. */
  stop: number | null;
  leg: number;
  at: [number, number];
  turn_deg: number;
  /** The body's outline every few metres (rings). */
  outlines: [number, number][][];
  /** The paths of the body's outer corners. */
  traces: [number, number][][];
  conflicts: { kind: SweptConflictKind; at: [number, number]; depth_m: number }[];
}

/** Rust `street_geometry::swept::SweptOutput`. */
export interface SweptOutput {
  places: SweptPlace[];
  /** The tightest radius the front axle was given, m. */
  min_radius_m: number;
}

/** Starts the lane engine; `null` where the browser cannot run it (no Web Workers). Tests inject a fake. */
export type LaneEngineLoader = () => Promise<LaneEngine | null>;

/** Messages to the worker (lanes.worker.ts). */
export type LaneWorkerRequest =
  | { kind: "tile"; key: string; xml: string }
  | { kind: "build"; id: number; keys: string[]; setups: StreetSetup[]; side: TrafficSide }
  | {
      kind: "swept";
      id: number;
      keys: string[];
      setups: StreetSetup[];
      side: TrafficSide;
      /** `SweptInput` as JSON. */
      input: string;
    };

/** A request that gets an answer, before it is given its id. */
type Question = LaneWorkerRequest extends infer R
  ? R extends { id: number }
    ? Omit<R, "id">
    : never
  : never;

/** Answers from the worker. */
export type LaneWorkerReply = { id: number; json: string | null } | { id: number; error: string };

/**
 * Purpose: start the lane engine (osm2streets, ADR-0047) in a Web Worker.
 * Dependencies: apps/web/src/wasm/street-geometry, built by tools/wasm/build-street-geometry.sh; loaded only
 * when the street setup tool opens.
 */
export const loadLaneEngine: LaneEngineLoader = async () => {
  if (typeof Worker === "undefined") return null;
  // On the server (shell/serverWorker.ts); in the page only in the static viewer.
  const worker = startEngine(
    "lanes",
    () => new Worker(new URL("./lanes.worker.ts", import.meta.url), { type: "module" }),
  );
  const waiting = new Map<number, { resolve: (json: string | null) => void; reject: (e: Error) => void }>();
  let next = 0;
  worker.onmessage = (e: MessageEvent<LaneWorkerReply>) => {
    const w = waiting.get(e.data.id);
    if (!w) return;
    waiting.delete(e.data.id);
    if ("error" in e.data) w.reject(new Error(e.data.error));
    else w.resolve(e.data.json);
  };
  // Once the engine stopped (the server connection was lost), later questions fail at once instead of waiting for
  // an answer that never comes.
  let stopped: Error | null = null;
  worker.onerror = (e) => {
    stopped = new Error(e.message || "the lane engine stopped");
    for (const w of waiting.values()) w.reject(stopped);
    waiting.clear();
  };
  const ask = (req: Question) =>
    new Promise<string | null>((resolve, reject) => {
      if (stopped) return reject(stopped);
      const id = next++;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ ...req, id } as LaneWorkerRequest);
    });
  return {
    addTile: (key, xml) => worker.postMessage({ kind: "tile", key, xml } satisfies LaneWorkerRequest),
    build: async (keys, setups, side) => {
      const json = await ask({ kind: "build", keys: [...keys], setups: [...setups], side });
      return json ? (JSON.parse(json) as LaneGeometry) : null;
    },
    swept: async (keys, setups, side, input) => {
      const json = await ask({
        kind: "swept",
        keys: [...keys],
        setups: [...setups],
        side,
        input: JSON.stringify(input),
      });
      return json ? (JSON.parse(json) as SweptOutput) : { places: [], min_radius_m: 0 };
    },
    dispose: () => worker.terminate(),
  };
};
