/**
 * Signal corridors of the GIS tab (#282), as the project keeps them (drawing `signal-corridors`).
 */
import type { LonLat } from "../street-lines/types";
import type { ApproachInput } from "./plan";

/** A junction of a corridor: its OSM nodes, where it is, and its streets as the plan needs them. */
export interface CorridorJunction {
  nodes: number[];
  lonlat: LonLat;
  /** Its streets' names when it was picked, for the list. */
  name?: string;
  /** Its streets, from the street layout when it was last drawn (OSM, with the project's setups). */
  approaches: ApproachInput[];
}

/** One corridor: traffic lights in order along a street, with how its green wave is timed. */
export interface SignalCorridor {
  id: string;
  name: string;
  junctions: CorridorJunction[];
  /** Whose travel times the green wave follows: cars at a speed, or a street line's vehicles. */
  wave: "cars" | "line";
  /** The cars' speed, km/h; missing: the library's (`road.green_wave_speed_kmh`). */
  speed_kmh?: number;
  /** With `line`: the street line (its id, else its name). */
  line?: string;
  /** Weight of the direction from the first junction to the last, 0–1 (0.5: both alike). */
  weight_a: number;
  /** Used in road runs (the run is also done without it, for comparison). */
  on: boolean;
}

/** The drawing: every corridor of the project. */
export interface SignalCorridorsDoc {
  corridors: SignalCorridor[];
}
