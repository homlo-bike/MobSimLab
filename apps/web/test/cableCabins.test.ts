import { describe, expect, it } from "vitest";
import { ropewayLines } from "../src/features/tables/ropeways";
import { catalogueCabin, catalogueCabins } from "../src/kits/cabinCatalogue";
import { CABINS } from "../src/kits/cabins";
import { type SpanDoc, spanSaved, spanSystemOf } from "../src/kits/lineSave";
import type { SavedPluginLine } from "../src/kits/saved";
import type { SpanView } from "../src/kits/types";
import { findMode } from "../src/plugins/registry";

const doc = (over: Partial<SpanDoc> = {}): SpanDoc => ({
  name: "C1",
  mode: "cable_car",
  system: "mgd",
  stations: [],
  towers: [],
  lineSpeed: null,
  interval: null,
  ...over,
});

const MODE = findMode("cable_car")?.mode;
const VALUES = { "ropeway.line_speed_ms": 6, "ropeway.cabin_capacity": 8, "ropeway.cabin_interval_s": 12 };

describe("catalogue cabins in the cable car tool", () => {
  it("lists the catalogue's cabins by ropeway system", () => {
    expect(CABINS.length).toBeGreaterThanOrEqual(1);
    expect(catalogueCabins("mgd").map((c) => c.id)).toContain("poma_pure");
    expect(catalogueCabins("mgd").every((c) => c.ropeway_system === "mgd")).toBe(true);
    // A cabin of another system is not the line's cabin.
    expect(catalogueCabin("poma_pure", "3s")).toBeUndefined();
    expect(catalogueCabin("poma_pure", "mgd")).toMatchObject({ places: 10, max_line_speed_ms: 7 });
  });

  it("keeps the system's values when the line runs no catalogue cabin", () => {
    const s = spanSystemOf(doc(), VALUES, MODE);
    expect(s).toMatchObject({ line_speed_ms: 6, cabin_capacity: 8 });
  });

  it("takes the picked cabin's places, and never a faster line speed than the system's", () => {
    const s = spanSystemOf(doc({ cabinId: "poma_pure" }), VALUES, MODE);
    expect(s).toMatchObject({ line_speed_ms: 6, cabin_capacity: 10 });
    // A system default above the cabin's highest line speed is capped by it.
    const fast = spanSystemOf(doc({ cabinId: "poma_pure" }), { ...VALUES, "ropeway.line_speed_ms": 8 }, MODE);
    expect(fast.line_speed_ms).toBe(7);
  });

  it("lets the planner's line speed win, and ignores a cabin of another system", () => {
    const own = spanSystemOf(doc({ cabinId: "poma_pure", lineSpeed: 7.5 }), VALUES, MODE);
    expect(own.line_speed_ms).toBe(7.5);
    const other = spanSystemOf(doc({ system: "3s", cabinId: "poma_pure" }), VALUES, MODE);
    expect(other.cabin_capacity).toBe(8);
  });

  it("saves the picked cabin with the noise shape and gives the tables its places and speed cap", () => {
    const A: [number, number] = [36.2826, 33.5249];
    const B: [number, number] = [36.2778, 33.5307];
    const view = {
      stops: [
        { station: 0, run_s: 0, dwell_s: 0 },
        { station: 1, run_s: 130, dwell_s: 0 },
      ],
      headway_s: 12,
      trip_time_s: 130,
      sections: [],
    } as unknown as SpanView;
    const line = (cabinId: string | null): Record<string, SavedPluginLine> => {
      const d = doc({
        cabinId,
        stations: [
          { name: "A", lonlat: A, kind: "terminal", boarding: false, elevation_m: 0 },
          { name: "B", lonlat: B, kind: "terminal", boarding: false, elevation_m: 0 },
        ],
        towers: [null],
      });
      return { "cable-car": spanSaved(d, view, spanSystemOf(d, VALUES, MODE), "#7c3aed", "cable-car") };
    };
    const picked = line("poma_pure");
    expect(picked["cable-car"]!.noise).toMatchObject({ cabin_id: "poma_pure" });
    expect(line(null)["cable-car"]!.noise).not.toHaveProperty("cabin_id");
    const day = { firstS: 6 * 3600, lastS: 22 * 3600, peaks: [] as [number, number][] };
    const prefs = { "ropeway.line_speed_ms": 8, "ropeway.cabin_capacity": 8 };
    const [plain] = ropewayLines(line(null), day, undefined, prefs);
    const [cabin] = ropewayLines(picked, day, undefined, prefs);
    expect(plain!.placesPerCabin).toBe(8);
    expect(cabin!.placesPerCabin).toBe(10);
    // At 7 m/s instead of 8 m/s the same cabin interval needs more cabins on the rope.
    expect(cabin!.inService).toBeGreaterThanOrEqual(plain!.inService);
  });
});
