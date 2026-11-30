/** Answers of the walk analysis engine that the API's agent tools and the web app both read (README.md). */

/** Raw result of the Rust coverage (crates/street-routing `walk::CoverageResult`). */
export interface CoverageResult {
  demand_kind: "points" | "street_length_m" | "street_cells";
  total: number;
  covered: number;
  share: number;
  buffer_share: number;
  groups: { label: string; covered: number; share: number }[];
  minutes_bands: { from_min: number; to_min: number | null; demand: number }[];
  study_area: [number, number, number, number];
  stops_off_network: string[];
  demand_off_network: number;
  /** Uncovered demand, largest first; `nearest` is the walk time to the nearest stop, s (null: unreachable). */
  uncovered: { lon: number; lat: number; weight: number; nearest: number | null }[];
}
