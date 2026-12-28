import { describe, expect, it } from "vitest";
import type { DemandResult } from "../src/features/demand/api";
import { fitReport, fitStats, geh, modelledCount, observedShares, r2 } from "../src/features/fit/report";

/** A demand result with two lines and three stops; only what the report reads. */
function result(): DemandResult {
  return {
    totals: { trips: 1000, by_mode: { transit: 250, car: 500, walk: 200, cycle: 50 }, car_km: 7.5 },
    transit: {
      lines: [
        { id: "rail:l1", name: "T1", mode: "tram", patterns: [{ boardings: { day: [300, 100] } }] },
        {
          id: "bus:b2",
          name: "Bus 2",
          mode: "bus",
          patterns: [{ boardings: { day: [50] } }, { boardings: { day: [50] } }],
        },
      ],
      stops: {
        s1: { name: "Central", boardings: 200, alightings: 180 },
        s2: { name: "central", boardings: 40, alightings: 30 },
        s3: { name: "Harbour", boardings: 100, alightings: 120 },
      },
    },
  } as unknown as DemandResult;
}

describe("the fit report", () => {
  it("reads the observed shares as the calibration does", () => {
    expect(observedShares({ car: 40, transit: 20, walk: 20, cycle: 10 })).toEqual({
      car: 40 / 90,
      transit: 20 / 90,
      walk: 20 / 90,
      cycle: 10 / 90,
    });
    expect(observedShares({ car: 0.5, transit: 0.5 })).toMatchObject({ car: 0.5, walk: 0 });
    expect(observedShares(undefined)).toBeNull();
    expect(observedShares({ car: 0 })).toBeNull();
  });

  it("works GEH out as for hourly flows", () => {
    expect(geh(100, 100)).toBe(0);
    expect(geh(0, 0)).toBe(0);
    expect(geh(150, 100)).toBeCloseTo(Math.sqrt((2 * 2500) / 250), 9);
  });

  it("matches a line or stop by id, else by name, as the calibration does", () => {
    const r = result();
    expect(modelledCount(r, "line", "rail:l1")).toBe(400);
    expect(modelledCount(r, "line", " bus  2 ")).toBe(100);
    expect(modelledCount(r, "stop", "s3")).toBe(100);
    // Every stop of a name together (a station served by several lines).
    expect(modelledCount(r, "stop", "CENTRAL")).toBe(240);
    expect(modelledCount(r, "stop", "Nowhere")).toBeNull();
    // Not a key the object inherits (code review).
    expect(modelledCount(r, "stop", "constructor")).toBeNull();
    expect(modelledCount(r, "stop", "toString")).toBeNull();
  });

  it("gives the share under GEH 5, %RMSE and R² of the counts the run has", () => {
    const s = fitStats(
      [
        { kind: "stop", id: "Central", value: 240 },
        { kind: "stop", id: "Harbour", value: 300 },
        { kind: "line", id: "T1", value: 380 },
        { kind: "stop", id: "Nowhere", value: 50 },
      ],
      result(),
      1,
    );
    expect(s.matched).toBe(3);
    expect(s.rows[3]).toEqual({ kind: "stop", id: "Nowhere", observed: 50, modelled: null, geh: null });
    // Harbour is 100 against 300: GEH 14.1; the other two are under 5.
    expect(s.rows[1]!.geh).toBeCloseTo(14.14, 2);
    expect(s.geh_under_5_share).toBeCloseTo(0.667, 3);
    expect(s.rmse_pct).toBeCloseTo((Math.sqrt((0 + 200 ** 2 + 20 ** 2) / 3) / (920 / 3)) * 100, 1);
    expect(s.r2).not.toBeNull();
  });

  it("has R² only with two pairs or more that vary", () => {
    expect(r2([[1, 1]])).toBeNull();
    expect(
      r2([
        [1, 2],
        [1, 3],
      ]),
    ).toBeNull();
    expect(
      r2([
        [1, 2],
        [2, 4],
        [3, 6],
      ]),
    ).toBe(1);
  });

  it("compares the typed boardings per station, the mode shares and the car trip", () => {
    const f = fitReport(
      result(),
      {
        shares: { transit: 30, car: 50 },
        meanCarKm: 8,
        counts: [{ kind: "line", id: "rail:l1", value: 400 }],
      },
      { Central: 240, Harbour: 90 },
      10,
    );
    expect(f.has_run).toBe(true);
    expect(f.counts.rows[0]).toMatchObject({ modelled: 400, geh: 0 });
    expect(f.stations.rows.map((r) => [r.id, r.modelled])).toEqual([
      ["Central", 240],
      ["Harbour", 100],
    ]);
    // Scaled to add up to 1 as the calibration reads them; a mode left out counts as 0.
    expect(f.mode_shares.transit).toEqual({ observed: 0.375, modelled: 0.25 });
    expect(f.mode_shares.car).toEqual({ observed: 0.625, modelled: 0.5 });
    expect(f.mode_shares.walk).toEqual({ observed: 0, modelled: 0.2 });
    expect(f.mean_car_km).toEqual({ observed: 8, modelled: 7.5 });
    expect(f.notes).toEqual([]);
  });

  it("says what is missing before a run or any observation", () => {
    const f = fitReport(null, null, null, 10);
    expect(f.has_run).toBe(false);
    expect(f.counts).toEqual({ rows: [], matched: 0, geh_under_5_share: null, rmse_pct: null, r2: null });
    expect(f.mode_shares.car).toEqual({ observed: null, modelled: null });
    expect(f.notes).toHaveLength(2);
    const typed = fitReport(null, null, { Central: 10 }, 10);
    expect(typed.stations.rows[0]).toMatchObject({ id: "Central", modelled: null });
    expect(typed.notes).toHaveLength(1);
  });
});
