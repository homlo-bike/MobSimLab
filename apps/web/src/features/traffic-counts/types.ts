/**
 * Traffic counts and an uploaded car matrix (#286), kept with the project (drawing kind `traffic-counts`). A road
 * run can take its background traffic from a car matrix (the demand model's or this one) fitted to these counts.
 */
import type { LonLat } from "../street-lines/types";

/** Cars counted in a time window on a street (one way or both) or into a junction. */
export interface TrafficCount {
  id: string;
  name: string;
  kind: "street" | "junction";
  /** The OSM way counted (a count tapped on a street); absent for a count from a file. */
  way?: number;
  /** The OSM nodes of the junction counted (a count tapped on a junction); absent for a count from a file. */
  nodes?: number[];
  lonlat: LonLat;
  /** Direction the counted cars drive, degrees from north; null: both directions. */
  towards_deg: number | null;
  /** Window of the count, s after midnight. */
  from_s: number;
  to_s: number;
  /** Cars counted in the window. */
  cars: number;
}

/** A car matrix the planner uploaded: cars an hour between the project's zones, by zone id. */
export interface UploadedMatrix {
  /** The file's name. */
  name: string;
  rows: [string, string, number][];
}

export interface TrafficCountsDoc {
  counts: TrafficCount[];
  matrix?: UploadedMatrix;
}
