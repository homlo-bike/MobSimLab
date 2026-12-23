import { describe, expect, it } from "vitest";
import { ferryLines } from "../src/features/tables/ferries";
import { type WaterDoc, waterSettingsOf } from "../src/kits/lineSave";
import type { SavedPluginLine } from "../src/kits/saved";
import { catalogueVessel, catalogueVessels } from "../src/kits/vesselCatalogue";
import { VESSELS } from "../src/kits/vessels";

const doc = (over: Partial<WaterDoc> = {}): WaterDoc => ({
  name: "F1",
  mode: "ferry",
  vessel: "catamaran",
  piers: [],
  calls: [],
  zones: [],
  headwayMin: 15,
  layoverS: null,
  paxPerCall: null,
  speedKn: null,
  ...over,
});

const VALUES = {
  "ferry.service_speed_kn": 25,
  "ferry.passenger_capacity": 250,
  "ferry.air_draft_m": 6,
  "ferry.draught_m": 1.5,
  "ferry.pax_per_call_share": 0.5,
};

describe("catalogue vessels in the ferry tool", () => {
  it("lists the catalogue's ferries by vessel type", () => {
    expect(VESSELS.length).toBeGreaterThanOrEqual(5);
    for (const type of ["monohull", "catamaran", "hydrofoil"]) {
      expect(catalogueVessels(type).length).toBeGreaterThan(0);
      expect(catalogueVessels(type).every((v) => v.vessel_type === type)).toBe(true);
    }
    // A vessel of another type is not the line's vessel.
    expect(catalogueVessel("candela_p-12-shuttle", "catamaran")).toBeUndefined();
    expect(catalogueVessel("candela_p-12-shuttle", "hydrofoil")?.passengers).toBe(30);
  });

  it("keeps the vessel type's values when the line runs no catalogue vessel", () => {
    const { vessel, pax } = waterSettingsOf(doc(), VALUES);
    expect(vessel).toMatchObject({ service_speed_kn: 25, capacity: 250, air_draft_m: 6, draught_m: 1.5 });
    expect(pax).toBe(125);
  });

  it("takes speed, passengers, draught and air draught from the picked vessel", () => {
    const { vessel, pax } = waterSettingsOf(doc({ vesselId: "damen_fast-ferry-4212" }), VALUES);
    expect(vessel).toMatchObject({ service_speed_kn: 28, capacity: 445, draught_m: 1.6, air_draft_m: 12.8 });
    expect(pax).toBe(223);
  });

  it("lets the planner's speed win, and falls back where the catalogue has no value", () => {
    const own = waterSettingsOf(doc({ vesselId: "damen_fast-ferry-4212", speedKn: 20 }), VALUES).vessel;
    expect(own.service_speed_kn).toBe(20);
    const foil = waterSettingsOf(
      doc({ vessel: "hydrofoil", vesselId: "candela_p-12-shuttle" }),
      VALUES,
    ).vessel;
    expect(foil).toMatchObject({ capacity: 30, service_speed_kn: 25, draught_m: 1.5, air_draft_m: 6 });
  });

  it("ignores a picked vessel of another type", () => {
    const { vessel } = waterSettingsOf(
      doc({ vessel: "monohull", vesselId: "damen_fast-ferry-4212" }),
      VALUES,
    );
    expect(vessel.capacity).toBe(250);
  });

  it("gives the tables the picked vessel's passengers", () => {
    const line = (vessel_id?: string): Record<string, SavedPluginLine> => ({
      f: {
        kit: "water-route",
        doc: { mode: "ferry", vessel: "catamaran" },
        line: {
          id: "f",
          mode: "ferry",
          name: "F",
          color: "#0284c7",
          stops: [
            { name: "A", lonlat: [35.49, 33.9] },
            { name: "B", lonlat: [35.61, 33.98] },
          ],
          headwayS: 1800,
          directions: [
            [
              { stop: 0, run_s: 0, dwell_s: 0 },
              { stop: 1, run_s: 1200, dwell_s: 0 },
            ],
            [
              { stop: 1, run_s: 0, dwell_s: 0 },
              { stop: 0, run_s: 1200, dwell_s: 0 },
            ],
          ],
        },
        noise: {
          kit: "water-route",
          mode: "ferry",
          vessel: "catamaran",
          ...(vessel_id ? { vessel_id } : {}),
          headway_s: 1800,
          legs: [
            {
              path: [
                [35.49, 33.9],
                [35.61, 33.98],
              ],
              length_m: 15000,
              time_s: 1200,
            },
          ],
          berths: [
            { lonlat: [35.49, 33.9], name: "A", docked_s: 600 },
            { lonlat: [35.61, 33.98], name: "B", docked_s: 600 },
          ],
        },
      },
    });
    const day = { firstS: 6 * 3600, lastS: 22 * 3600, peaks: [] as [number, number][] };
    const [plain] = ferryLines(line(), day);
    const [picked] = ferryLines(line("damen_fast-ferry-3612-electric"), day);
    expect(picked!.placesPerVessel).toBe(200);
    expect(plain!.placesPerVessel).not.toBe(200);
  });
});
