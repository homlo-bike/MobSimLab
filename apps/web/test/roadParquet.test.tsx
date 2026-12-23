import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readZip } from "../src/features/gtfs/zip";
import { roadTables } from "../src/features/road-sim/export";
import { parquetFile } from "../src/features/road-sim/parquet";
import { ParquetDownload } from "../src/features/road-sim/RoadResults";
import type { Replay, RoadResult } from "../src/features/road-sim/types";

afterEach(cleanup);

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

/** The bytes of a small table, read back with Apache Arrow (pyarrow 26) when this test was written. */
const GOLD =
  "504152311500151a151a2c15041500150615060000040000000201020001000000371500152015202c150415001506150600000300000000000000feffffffffffffff1500154215422c15041500150615060000040000000201020015000000010100000000000000002042400000000000c040401504194c4806736368656d61150600150c250218046c696e652500001504250018016e00150c2502180867656f6d65747279001604191c193c26081c150c192500061918046c696e6515001604163c163c2608000026441c1504192500061918016e1500160416421642264400002686011c150c1925000619180867656f6d657472791500160416641664268601000016e201160400191c180367656f1893017b2276657273696f6e223a22312e312e30222c227072696d6172795f636f6c756d6e223a2267656f6d65747279222c22636f6c756d6e73223a7b2267656f6d65747279223a7b22656e636f64696e67223a22574b42222c2267656f6d657472795f7479706573223a5b22506f696e74225d2c2262626f78223a5b33362e32352c33332e352c33362e32352c33332e355d7d7d7d0018094d6f6253696d4c6162004001000050415231";

const result = {
  notes: [],
  lines: [
    {
      index: 0,
      name: "7",
      mode: "bus",
      color: "#b91c1c",
      energy: "battery",
      problem: null,
      notes: [],
      vehicles: 2,
      cycle_s: 1800,
      circuit_m: 8200,
      trips: 12,
      trips_run: 11,
      mean_delay_s: 42.5,
      energy_use: {
        kwh: 310,
        km: 98,
        kwh_per_km: 3.16,
        battery_kwh: 350,
        min_charge_share: 0.21,
        ran_out: 0,
      },
    },
    {
      index: 1,
      name: "9",
      mode: "trolleybus",
      color: "#1d4ed8",
      energy: "trolleybus",
      problem: "no route",
      notes: [],
      vehicles: 0,
      cycle_s: 0,
      circuit_m: 0,
    },
  ],
  events: [
    { kind: "gridlock", t: 30_000, vehicle: "0.1", line: 0, lonlat: [36.3, 33.51] },
    { kind: "not_back", t: 40_000, vehicle: "0.2", line: 0, lonlat: null },
  ],
  hotspots: [{ kind: "signal", name: "", lonlat: [36.31, 33.52], lost_s: 900, lines: [0, 1] }],
  network: null,
  traffic: null,
  run: null,
} as unknown as RoadResult;

const replay: Replay = {
  version: 1,
  begin: 28_800,
  frame_s: 2,
  frames: 10,
  lines: [{ index: 0, name: "7", color: "#b91c1c", mode: "bus" }],
  vehicles: [
    {
      id: "0.1",
      line: 0,
      number: 1,
      slot_out: null,
      slot_in: null,
      f0: 3,
      s: [3_630_000, 3_351_000, 90, 30, 80, 3_630_100, 3_351_000, 90, 32.5, -1],
      st: [28_800, 28_805, 28_830, 1, 29_400, -1, -1, 0],
    },
    // Never left the depot: no samples.
    { id: "0.2", line: 0, number: 2, slot_out: null, slot_in: null, f0: -1, s: [] },
  ],
  events: [],
};

const column = (t: { columns: { name: string; values: unknown[] }[] }, name: string) =>
  t.columns.find((c) => c.name === name)!.values;

describe("road tables: cars and conflicts", () => {
  it("adds the conflict places and the cars' emissions when the run has them", () => {
    const tables = roadTables(
      {
        ...result,
        emissions: {
          model: "HBEFA4/PC_petrol_Euro-4",
          total: { car_km: 100, fuel_kg: 6, co2_kg: 19, nox_g: 25, pm_g: 4 },
          streets: [{ name: "Baghdad Street", car_km: 10, fuel_kg: 0.6, co2_kg: 1.9, nox_g: 2.5, pm_g: 0.4 }],
        },
        conflicts: {
          limits: { ttc_s: 1.5, drac_mps2: 3.4, pet_s: 2 },
          total: 6,
          by_kind: { rear_end: 1, merging: 0, crossing: 5, other: 0 },
          with_lines: 2,
          places: [
            {
              kind: "junction",
              name: "",
              lonlat: [36.3, 33.5],
              n: 6,
              rear_end: 1,
              merging: 0,
              crossing: 5,
              other: 0,
              lines: [0],
            },
          ],
        },
      },
      null,
    );
    const cars = tables.find((t) => t.name === "car_emissions")!;
    expect(column(cars, "street")).toEqual([null, "Baghdad Street"]);
    expect(column(cars, "co2_kg")).toEqual([19, 1.9]);
    expect(column(cars, "emission_class")).toEqual(["HBEFA4/PC_petrol_Euro-4", "HBEFA4/PC_petrol_Euro-4"]);
    const conflicts = tables.find((t) => t.name === "conflicts")!;
    expect(column(conflicts, "conflicts")).toEqual([6]);
    expect(column(conflicts, "lines")).toEqual(["7"]);
    expect(column(conflicts, "geometry")).toEqual([[36.3, 33.5]]);
    expect(roadTables(result, null).some((t) => t.name === "conflicts" || t.name === "car_emissions")).toBe(
      false,
    );
  });
});

describe("Parquet writer", () => {
  it("writes the bytes Apache Arrow reads as the same table", () => {
    const file = parquetFile([
      { name: "line", type: "text", values: ["7", null] },
      { name: "n", type: "int", values: [3, -2] },
      {
        name: "geometry",
        type: "point",
        values: [[36.25, 33.5], null],
      },
    ]);
    expect(hex(file)).toBe(GOLD);
    expect(new TextDecoder().decode(file.subarray(0, 4))).toBe("PAR1");
    expect(new TextDecoder().decode(file.subarray(-4))).toBe("PAR1");
    // The footer's length leads back to where the column pages end.
    const footer = new DataView(file.buffer).getUint32(file.length - 8, true);
    expect(footer).toBeGreaterThan(0);
    expect(new TextDecoder().decode(file.subarray(file.length - 8 - footer, file.length - 8))).toContain(
      '"primary_column":"geometry"',
    );
    expect(() =>
      parquetFile([
        { name: "a", type: "int", values: [1] },
        { name: "b", type: "int", values: [] },
      ]),
    ).toThrow();
  });
});

describe("road run tables", () => {
  it("makes a table of lines, events, hotspots, trajectories and stop times", () => {
    const tables = roadTables(result, replay);
    expect(tables.map((t) => t.name)).toEqual(["lines", "events", "hotspots", "trajectories", "stop_times"]);
    const [lines, events, hotspots, tracks, stops] = tables as [
      (typeof tables)[0],
      (typeof tables)[0],
      (typeof tables)[0],
      (typeof tables)[0],
      (typeof tables)[0],
    ];
    expect(column(lines, "line")).toEqual(["7", "9"]);
    expect(column(lines, "energy_kwh")).toEqual([310, null]);
    expect(column(lines, "mean_delay_s")).toEqual([42.5, null]);
    expect(column(lines, "problem")).toEqual([null, "no route"]);
    expect(column(events, "geometry")).toEqual([[36.3, 33.51], null]);
    expect(column(events, "line")).toEqual(["7", "7"]);
    expect(column(hotspots, "street")).toEqual([null]);
    expect(column(hotspots, "lines")).toEqual(["7, 9"]);
    // Two samples, from the vehicle's first frame on, two seconds apart.
    expect(column(tracks, "t_s")).toEqual([28_806, 28_808]);
    expect(column(tracks, "geometry")).toEqual([
      [36.3, 33.51],
      [36.301, 33.51],
    ]);
    expect(column(tracks, "charge_pct")).toEqual([80, null]);
    expect(column(tracks, "speed_kmh")).toEqual([30, 32.5]);
    expect(column(stops, "kind")).toEqual(["first", "along"]);
    expect(column(stops, "delay_s")).toEqual([30, null]);
    expect(column(stops, "arrival_s")).toEqual([28_805, null]);
    expect(column(stops, "stop_seq")).toEqual([1, 2]);
    // Without a replay, and without events: only what there is.
    expect(roadTables({ ...result, events: [], hotspots: undefined }, null).map((t) => t.name)).toEqual([
      "lines",
    ]);
  });

  it("reads the stop times of a replay with a stop table, five numbers per stop, as before", () => {
    const v = replay.vehicles[0]!;
    const five = {
      ...replay,
      stops: [{ id: "road:0:0", name: "A", at: null }],
      vehicles: [{ ...v, st: [28_800, 28_805, 28_830, 1, 0, 29_400, -1, -1, 0, 0] }],
    };
    const stops = (r: typeof replay) => roadTables(result, r).find((t) => t.name === "stop_times")!;
    expect(stops(five)).toEqual(stops(replay));
  });

  it("downloads the tables as a zip, also when the replay does not load", async () => {
    const save = vi.fn();
    const { rerender } = render(
      <ParquetDownload
        result={result}
        loadReplay={async () => replay}
        name="road-run-07:00-09:00"
        save={save}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Download Parquet" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const [blob, name] = save.mock.calls[0] as [Blob, string];
    expect(name).toBe("road-run-07-00-09-00-parquet.zip");
    const files = await readZip(new Uint8Array(await blob.arrayBuffer()), () => true);
    expect(Object.keys(files).sort()).toEqual([
      "events.parquet",
      "hotspots.parquet",
      "lines.parquet",
      "stop_times.parquet",
      "trajectories.parquet",
    ]);
    rerender(
      <ParquetDownload
        result={result}
        loadReplay={async () => {
          throw new Error("gone");
        }}
        name="x"
        save={save}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Download Parquet" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    const second = await readZip(
      new Uint8Array(await (save.mock.calls[1]![0] as Blob).arrayBuffer()),
      () => true,
    );
    expect(Object.keys(second).sort()).toEqual(["events.parquet", "hotspots.parquet", "lines.parquet"]);
  });
});
